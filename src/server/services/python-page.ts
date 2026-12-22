// Python ブロックの隔離ページと、その CSP の正本（純粋関数）。
// 出す口（routes/python-sandbox.ts）から分けてある理由は sandbox-page.ts と同じ（Node.js にも Hono にも頼らない）。

/** Worker の中身（classic worker）。Pyodide を RT から読み、コードを実行して結果を返す */
const WORKER_SOURCE = `
let started = false;
self.onmessage = async (ev) => {
  if (started) return;
  started = true;
  const { code, rt, limits, tables } = ev.data;
  const post = (m) => self.postMessage(m);
  // 出力は stdout / stderr 合計で上限まで。超えたぶんは捨てる
  let textBytes = 0;
  let truncated = false;
  const out = [];
  const err = [];
  const take = (list) => (line) => {
    if (truncated) return;
    const size = line.length + 1;
    if (textBytes + size > limits.textBytes) {
      truncated = true;
      list.push("[output truncated]");
      return;
    }
    textBytes += size;
    list.push(line);
  };
  const result = { kind: "result", stdout: "", stderr: "", images: [], packages: [], imported: [], missing: [], reads: [], writes: [], tableWrites: [] };
  try {
    post({ kind: "status", phase: "loading-runtime" });
    // classic worker: importScripts は CORS を要らず、CSP の script-src（RT）だけで通る
    importScripts(rt + "pyodide.js");
    const pyodide = await loadPyodide({
      indexURL: rt,
      lockFileURL: rt + "pyodide-lock.json",
      packageBaseUrl: rt,
      stdout: take(out),
      stderr: take(err),
      env: { MPLBACKEND: "Agg" },
    });
    post({ kind: "status", phase: "loading-packages" });
    // lock にある依存だけ読む（micropip で PyPI から入れる道は作らない）
    // 「Loading …」の案内は出力に混ぜない（読み込みの失敗だけ stderr へ）
    // 読み込みに失敗しても止めない（何が読めなかったかを下で数え、コードは import の所で自分のエラーを出す）
    try {
      await pyodide.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: take(err) });
    } catch (e) {
      take(err)(String(e && e.message ? e.message : e));
    }
    pyodide.runPython(\`
import sys, io, base64, warnings, math, numbers, json
from collections.abc import Mapping
from pyodide.code import eval_code_async

# ノートの表（tables）。読んだ表の名前と、書きたい内容（表・列・文字の並び）をここに覚え、実行のあとで親へ申告する。
# 実際に表へ書くかは親（アプリ）が決める。ここで覚えた値は利用者のコードから書き換えられるので、親は形と上限を確かめ直す
__graphium_state = {"tables": None, "reads": [], "writes": {}, "table_writes": {}}

def __graphium_setup(data_json, max_rows, max_cell, max_total, max_writes, max_cols):
    data = json.loads(data_json) or {}
    reads = __graphium_state["reads"]
    writes = __graphium_state["writes"]
    table_writes = __graphium_state["table_writes"]
    omitted = set(data.get("omitted") or [])
    store = {}

    def cell(v):
        if v is None or type(v).__name__ in ("NAType", "NaTType"):
            return ""
        if isinstance(v, str):
            s = v
        elif isinstance(v, bool):
            s = str(v)
        elif isinstance(v, numbers.Integral):
            s = str(int(v))
        else:
            try:
                f = float(v)
            except Exception:
                s = str(v)
            else:
                s = "" if (math.isnan(f) or math.isinf(f)) else format(f, ".12g")
        return s[:max_cell]

    def size_of(texts):
        return sum(len(json.dumps(s, ensure_ascii=False)) + 1 for s in texts)

    # 書く予定の文字数の合計（列ごと・表ごとの全部）。skip_key / skip_table は差し替えるぶんを除く
    def total_written(skip_key=None, skip_table=None):
        total = 0
        for k, other in writes.items():
            if k != skip_key:
                total += size_of(other)
        for name, (headers, rows) in table_writes.items():
            if name != skip_table:
                total += size_of(headers) + sum(size_of(r) for r in rows)
        return total

    def header_name(h):
        if isinstance(h, tuple):
            h = " ".join(str(x) for x in h)
        return str(h).strip()

    def is_frame(v):
        return hasattr(v, "columns") and hasattr(v, "index") and hasattr(v, "reset_index")

    def column_items(values):
        if isinstance(values, (str, bytes)) or not hasattr(values, "__iter__"):
            raise TypeError("each column must be a list of values")
        items = values.tolist() if hasattr(values, "tolist") else list(values)
        return items if isinstance(items, list) else [items]

    # 代入された値を (見出し, 行) にそろえる。DataFrame / {列名: [値…]} / dict の list
    def to_grid(value):
        if is_frame(value):
            if len(value) > max_rows:
                raise ValueError("too many rows to write to a table (limit " + str(max_rows) + ")")
            frame = value if type(value.index).__name__ == "RangeIndex" else value.reset_index()
            headers = [header_name(c) for c in frame.columns]
            if len(headers) > max_cols:
                raise ValueError("too many columns to write to a table (limit " + str(max_cols) + ")")
            rows = frame.astype(object).values.tolist()
        elif isinstance(value, Mapping):
            headers = [header_name(c) for c in value.keys()]
            if len(headers) > max_cols:
                raise ValueError("too many columns to write to a table (limit " + str(max_cols) + ")")
            cols = [column_items(v) for v in value.values()]
            n = len(cols[0]) if cols else 0
            if any(len(c) != n for c in cols):
                raise ValueError("every column must have the same number of values")
            if n > max_rows:
                raise ValueError("too many rows to write to a table (limit " + str(max_rows) + ")")
            rows = [[c[i] for c in cols] for i in range(n)]
        elif isinstance(value, (list, tuple)) and all(isinstance(r, Mapping) for r in value):
            if len(value) > max_rows:
                raise ValueError("too many rows to write to a table (limit " + str(max_rows) + ")")
            keys = []
            for r in value:
                for k in r.keys():
                    if k not in keys:
                        keys.append(k)
            headers = [header_name(k) for k in keys]
            if len(headers) > max_cols:
                raise ValueError("too many columns to write to a table (limit " + str(max_cols) + ")")
            rows = [[r.get(k) for k in keys] for r in value]
        else:
            raise TypeError("assign a pandas DataFrame, a dict of column lists, or a list of dicts")
        if not headers or any(h == "" for h in headers) or len(set(headers)) != len(headers):
            raise ValueError("column names must be non-empty and unique")
        if not rows:
            raise ValueError("there are no rows to write to a table")
        return headers, rows

    class Table(dict):
        """One table of the note: column name -> list of values (numbers where the cells read as numbers).

        .text[column] is the cell text as written, .units[column] the unit when every cell of the column has the same one,
        .rows the row names (first column). Assigning a list to a column asks the app to write it back to the table.
        """

        def __init__(self, name, columns, rows):
            super().__init__()
            self.name = name
            self.rows = list(rows)
            self.text = {}
            self.units = {}
            for c in columns:
                values = c.get("values")
                dict.__setitem__(self, c["name"], list(values) if values is not None else list(c["text"]))
                self.text[c["name"]] = list(c["text"])
                if c.get("unit"):
                    self.units[c["name"]] = c["unit"]

        def __setitem__(self, column, values):
            if not isinstance(column, str) or not column.strip():
                raise KeyError("the column name must be a non-empty string")
            if isinstance(values, (str, bytes)) or not hasattr(values, "__iter__"):
                raise TypeError("assign a list of values, one per row")
            items = values.tolist() if hasattr(values, "tolist") else list(values)
            if not isinstance(items, list):
                items = [items]
            if len(items) > max_rows:
                raise ValueError("too many rows to write back (limit " + str(max_rows) + ")")
            if len(items) != len(self.rows):
                raise ValueError("table " + repr(self.name) + " has " + str(len(self.rows)) + " rows, but " + str(len(items)) + " values were assigned (give one value per row)")
            if self.name in table_writes:
                raise ValueError("table " + repr(self.name) + " is already written as a whole table in this run; do not mix tables[name] = ... with tables[name][column] = ...")
            key = (self.name, column.strip())
            if key not in writes and len(writes) >= max_writes:
                raise ValueError("too many columns to write back (limit " + str(max_writes) + ")")
            texts = [cell(v) for v in items]
            total = size_of(texts) + total_written(skip_key=key)
            if total > max_total:
                raise ValueError("too much text to write back to tables")
            writes[key] = texts
            dict.__setitem__(self, column, items)

        def __repr__(self):
            return "Table(" + repr(self.name) + ", columns=" + repr(list(self.keys())) + ", rows=" + str(len(self.rows)) + ")"

    class Tables(Mapping):
        """The tables of this note, by name: tables["name"]["column"]."""

        def __getitem__(self, name):
            if name in omitted:
                raise KeyError(str(name) + ": this table is too large to pass to Python")
            if name not in store:
                raise KeyError("no table named " + repr(name) + " in this note. Tables: " + ", ".join(store))
            if name not in reads:
                reads.append(name)
            return store[name]

        def __setitem__(self, name, value):
            """tables["name"] = DataFrame / dict of lists / list of dicts: ask the app to write the whole table (the first column names the rows)."""
            if not isinstance(name, str) or not name.strip():
                raise KeyError("the table name must be a non-empty string")
            name = name.strip()
            if any(k[0] == name for k in writes):
                raise ValueError("table " + repr(name) + " already has columns written in this run; do not mix tables[name] = ... with tables[name][column] = ...")
            if name not in table_writes and len(table_writes) >= max_writes:
                raise ValueError("too many tables to write (limit " + str(max_writes) + ")")
            headers, rows = to_grid(value)
            headers = [h[:max_cell] for h in headers]
            cells = [[cell(v) for v in r] for r in rows]
            if size_of(headers) + sum(size_of(r) for r in cells) + total_written(skip_table=name) > max_total:
                raise ValueError("too much text to write back to tables")
            table_writes[name] = (headers, cells)

        def __iter__(self):
            return iter(store)

        def __len__(self):
            return len(store)

        def __repr__(self):
            return "tables(" + repr(list(store)) + ")"

    for t in data.get("tables") or []:
        store[t["name"]] = Table(t["name"], t["columns"], t["rows"])
    __graphium_state["tables"] = Tables()

def __graphium_io():
    writes = [{"table": k[0], "column": k[1], "texts": v} for k, v in __graphium_state["writes"].items()]
    tables = [{"table": name, "headers": h, "rows": r} for name, (h, r) in __graphium_state["table_writes"].items()]
    return json.dumps({"reads": list(__graphium_state["reads"]), "writes": writes, "tables": tables})

# plt.show() は図を自動で出すので不要。非対話バックエンドの「表示できない」警告だけ出さない（利用者のほかの警告は通常どおり出す）
warnings.filterwarnings("ignore", message=".*FigureCanvasAgg is non-interactive.*", category=UserWarning)

async def __graphium_run(code):
    ns = {"__name__": "__main__", "tables": __graphium_state["tables"]}
    r = await eval_code_async(code, ns)
    return None if r is None else repr(r)

def __graphium_figs(max_count, max_bytes):
    plt = sys.modules.get("matplotlib.pyplot")
    imgs = []
    if plt is None:
        return imgs
    for num in plt.get_fignums()[:max_count]:
        buf = io.BytesIO()
        # 図の書き出しが出す非推奨の警告（利用者のコードの警告ではない）は出力に混ぜない
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            plt.figure(num).savefig(buf, format="png", dpi=100)
        data = buf.getvalue()
        if len(data) <= max_bytes:
            imgs.append(base64.b64encode(data).decode("ascii"))
    plt.close("all")
    return imgs
\`);
    // 配布には載っているのに、ここでは読み込めなかったもの（同梱していない・取れなかった）
    try {
      const lockPkgs = (pyodide._api && pyodide._api.lockfile_packages) || {};
      const loaded = pyodide.loadedPackages || {};
      const wanted = pyodide.pyodide_py.code.find_imports(code).toJs();
      result.missing = Object.keys(lockPkgs)
        .filter((n) => !(n in loaded) && Array.isArray(lockPkgs[n].imports) && lockPkgs[n].imports.some((i) => wanted.indexOf(i) >= 0))
        .slice(0, 20);
    } catch (e) {}
    // 利用者のコードを動かす前に、通信の口を塞ぐ（二重の守り）。CSP で止まっても、WKWebView では fetch が例外にならず
    // 60 秒の時間切れまで固まるので、実行環境（RT）宛て以外は、その場で TypeError にする。パッケージの読み込み（RT 宛て）は通す。
    // 差し替えは書き換え・削除できない形にして、利用者のコードから戻せないようにする
    (function () {
      const allowed = (u) => {
        try {
          const raw = u && typeof u === "object" && "url" in u ? u.url : u;
          return new URL(String(raw), self.location.href).href.indexOf(rt) === 0;
        } catch (e) {
          return false;
        }
      };
      const deny = () => new TypeError("Network access is not available in the Python block");
      const origFetch = self.fetch.bind(self);
      const guardedFetch = function fetch(input, init) {
        return allowed(input) ? origFetch(input, init) : Promise.reject(deny());
      };
      Object.defineProperty(self, "fetch", { value: guardedFetch, writable: false, configurable: false });
      if (typeof XMLHttpRequest !== "undefined") {
        const origOpen = XMLHttpRequest.prototype.open;
        const guardedOpen = function open(method, url) {
          if (!allowed(url)) throw deny();
          return origOpen.apply(this, arguments);
        };
        Object.defineProperty(XMLHttpRequest.prototype, "open", { value: guardedOpen, writable: false, configurable: false });
      }
      for (const name of ["WebSocket", "EventSource"]) {
        try {
          Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
        } catch (e) {}
      }
    })();
    // ノートの表を Python の tables にする（親が渡した写し。無ければ空）
    pyodide.globals.get("__graphium_setup")(JSON.stringify(tables || null), limits.writeRows, limits.writeCellChars, limits.writeTotalChars, limits.writes, limits.writeCols);
    post({ kind: "status", phase: "running" });
    try {
      const r = await pyodide.globals.get("__graphium_run")(code);
      if (typeof r === "string") result.repr = r.slice(0, 4000);
    } catch (e) {
      result.error = String(e && e.message ? e.message : e).slice(0, 20000);
    }
    try {
      pyodide.runPython("sys.stdout.flush(); sys.stderr.flush()");
      const figs = pyodide.globals.get("__graphium_figs")(limits.images, limits.imageBytes);
      result.images = figs.toJs();
      figs.destroy();
    } catch (e) {
      err.push("[figure export failed] " + String(e && e.message ? e.message : e).slice(0, 500));
    }
    // 読んだ表の名前と、表へ書きたい内容（申告。書くかどうかは親が決める）
    try {
      const io = JSON.parse(pyodide.globals.get("__graphium_io")());
      result.reads = Array.isArray(io.reads) ? io.reads.slice(0, 200) : [];
      result.writes = Array.isArray(io.writes) ? io.writes.slice(0, limits.writes) : [];
      result.tableWrites = Array.isArray(io.tables) ? io.tables.slice(0, limits.writes) : [];
    } catch (e) {
      result.reads = [];
      result.writes = [];
      result.tableWrites = [];
    }
    // この実行で読み込んだパッケージ（名前と版。版は Pyodide の lock から）。取れなければ空
    try {
      const lockPkgs = (pyodide._api && pyodide._api.lockfile_packages) || {};
      result.packages = Object.keys(pyodide.loadedPackages || {}).slice(0, 100).map((n) => {
        const e = lockPkgs[n];
        return { name: n, version: e && typeof e.version === "string" ? e.version : "" };
      });
    } catch (e) {
      result.packages = [];
    }
    // コードが直接 import したパッケージ（find_imports の import 名を lock の imports でパッケージ名に引き当て、読み込めたものだけ）。依存は含めない
    try {
      const lockPkgs = (pyodide._api && pyodide._api.lockfile_packages) || {};
      const byImport = {};
      for (const n of Object.keys(lockPkgs)) {
        const im = lockPkgs[n] && lockPkgs[n].imports;
        if (Array.isArray(im)) for (const i of im) if (!(i in byImport)) byImport[i] = n;
      }
      const loaded = pyodide.loadedPackages || {};
      const found = pyodide.pyodide_py.code.find_imports(code).toJs();
      const names = [];
      for (const i of found) {
        const n = byImport[i];
        if (n && n in loaded && names.indexOf(n) < 0) names.push(n);
      }
      result.imported = names.slice(0, 100);
    } catch (e) {
      result.imported = [];
    }
  } catch (e) {
    result.error = String(e && e.message ? e.message : e).slice(0, 20000);
  }
  result.stdout = out.join("\\n");
  result.stderr = err.join("\\n");
  post(result);
};
`;

/**
 * Python の隔離ページの HTML。rt は実行環境の URL（末尾は /）、nonce は CSP と同じ値。
 * Python のコードは中の Worker で動く。proof は sandbox-page.ts と同じ（渡したときだけ ready に付く）
 */
export function buildPythonPage({ rt, nonce, proof }: { rt: string; nonce: string; proof?: string }): string {
  // < をエスケープして script の中の文字列として安全に埋め込む
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  const proofField = proof ? `, proof: ${json(proof)}` : "";
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Python</title></head>
<body>
<script nonce="${nonce}">
(function () {
  var parent = window.parent;
  var RT = ${json(rt)};
  var WORKER_SOURCE = ${json(WORKER_SOURCE)};
  var LIMITS = { images: 8, imageBytes: 2 * 1024 * 1024, textBytes: 200 * 1024, writes: 20, writeRows: 50000, writeCellChars: 2000, writeTotalChars: 200 * 1024, writeCols: 200 };
  var MAX_CODE = 200 * 1024;
  // この枠の持ち主の目印。親は遷移の見張りに使う（mcp-app-sandbox と同じ）
  var token = "";
  try {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) token += ("0" + bytes[i].toString(16)).slice(-2);
  } catch (e) {
    token = String(Math.random()).slice(2) + String(Date.now());
  }
  // WebRTC は connect-src で止まらない（UDP が外へ出る）。CSP の webrtc 'block' に加えて書き換え不可で潰す
  ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCSessionDescription", "RTCIceCandidate", "RTCRtpSender", "RTCRtpReceiver", "RTCRtpTransceiver", "RTCSctpTransport", "RTCDtlsTransport", "RTCIceTransport"].forEach(function (name) {
    try {
      Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    } catch (e) {}
  });
  var ran = false;
  window.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (!data || data.type !== "graphium:python-run" || typeof data.code !== "string") return;
    // 1 つの枠で実行は 1 回。2 回目は受けない（再実行は親が枠を作り直す）
    if (ran) return;
    ran = true;
    var code = data.code.slice(0, MAX_CODE);
    // ノートの表の写し（親が「実行」を押した時点で作る。無ければ渡さない）
    var tables = data.tables && typeof data.tables === "object" ? data.tables : null;
    var worker;
    try {
      worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" })));
    } catch (e) {
      parent.postMessage({ type: "graphium:python-result", token: token, stdout: "", stderr: "", images: [], error: String(e && e.message || e).slice(0, 500) }, "*");
      return;
    }
    worker.onmessage = function (ev) {
      var m = ev.data || {};
      if (m.kind === "status") {
        parent.postMessage({ type: "graphium:python-status", token: token, phase: m.phase }, "*");
      } else if (m.kind === "result") {
        parent.postMessage({ type: "graphium:python-result", token: token, stdout: m.stdout, stderr: m.stderr, images: m.images, packages: m.packages, imported: m.imported, missing: m.missing, error: m.error, repr: m.repr, reads: m.reads, writes: m.writes, tableWrites: m.tableWrites }, "*");
      }
    };
    worker.onerror = function (ev) {
      parent.postMessage({ type: "graphium:python-result", token: token, stdout: "", stderr: "", images: [], error: String((ev && ev.message) || "Worker error").slice(0, 500) }, "*");
    };
    worker.postMessage({ code: code, rt: RT, limits: LIMITS, tables: tables });
  });
  // 生きている印（遷移の見張り用。mcp-app-sandbox と同じ型）
  var beat = function () {
    parent.postMessage({ type: "graphium:mcp-sandbox-alive", token: token }, "*");
  };
  parent.postMessage({ type: "graphium:mcp-sandbox-ready", token: token${proofField} }, "*");
  beat();
  setInterval(beat, 1000);
})();
</script>
</body></html>`;
}

/**
 * Python の隔離ページの CSP。通信と読み込みの先は実行環境（rt。パス付き）だけ。'self' は使わない。
 * ancestors は、このページを枠に入れてよい親
 */
export function buildPythonCsp({ rt, nonce, ancestors }: { rt: string; nonce: string; ancestors: readonly string[] }): string {
  return [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src 'unsafe-eval' 'wasm-unsafe-eval' blob: ${rt} 'nonce-${nonce}'`,
    `connect-src ${rt}`,
    "worker-src blob:",
    "img-src data: blob:",
    "style-src 'unsafe-inline'",
    "frame-src 'none'",
    "form-action 'none'",
    "webrtc 'block'",
    "base-uri 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
  ].join("; ");
}
