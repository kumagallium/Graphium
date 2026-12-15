// Python ブロックの隔離ページ（GET /python-sandbox）。/api の外に置く。
//
// mcp-app-sandbox.ts と同じ形（ready + token・生きている印・WebRTC 潰し・CSP の sandbox）だが、
// HTML を受けて書くのではなく、親から { type: "graphium:python-run", code, tables? } を 1 回だけ受け、
// Worker（blob）の中で Pyodide を動かす固定のページ。Python のコードは Worker の中で動くので、
// このページの DOM には触れない。通信と読み込みの先は <この応答のオリジン>/python-runtime/<版>/ だけ
// （パス付きで絞る。'self' は使わない）。クエリは受けない（許可先はサーバーが決める）。
// Pyodide の実行環境は routes/python-runtime-files.ts が配る。

import { Hono, type Context } from "hono";
import { randomBytes } from "node:crypto";
import { PYODIDE_VERSION } from "../services/python-runtime.js";

const app = new Hono();

// Host として受け付ける形（ホスト名または IPv4 / [IPv6]、任意でポート）
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]{2,45}\])(?::\d{1,5})?$/;

/**
 * この応答のオリジン（scheme://host[:port]）。dev の proxy / リバースプロキシの内側では、
 * 画面が見ているオリジンを X-Forwarded-Host / X-Forwarded-Proto で受ける。
 * 形が不正なら、要求の URL のオリジンに戻す（CSP を組む材料なので、形を確かめてから使う）
 */
export function responseOrigin(c: Context): string {
  const url = new URL(c.req.url);
  // 複数あるときは右端（直近のプロキシが足した値）を採る。左端はクライアントが好きに書ける
  const fwdHost = c.req.header("x-forwarded-host")?.split(",").pop()?.trim();
  const fwdProto = c.req.header("x-forwarded-proto")?.split(",").pop()?.trim().toLowerCase();
  const host = fwdHost && HOST_RE.test(fwdHost) ? fwdHost : url.host;
  const proto = fwdProto === "http" || fwdProto === "https" ? fwdProto : url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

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
  const result = { kind: "result", stdout: "", stderr: "", images: [], packages: [], imported: [], reads: [], writes: [] };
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
    await pyodide.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: take(err) });
    pyodide.runPython(\`
import sys, io, base64, warnings, math, numbers, json
from collections.abc import Mapping
from pyodide.code import eval_code_async

# ノートの表（tables）。読んだ表の名前と、書きたい内容（表・列・文字の並び）をここに覚え、実行のあとで親へ申告する。
# 実際に表へ書くかは親（アプリ）が決める。ここで覚えた値は利用者のコードから書き換えられるので、親は形と上限を確かめ直す
__graphium_state = {"tables": None, "reads": [], "writes": {}}

def __graphium_setup(data_json, max_rows, max_cell, max_total, max_writes):
    data = json.loads(data_json) or {}
    reads = __graphium_state["reads"]
    writes = __graphium_state["writes"]
    omitted = set(data.get("omitted") or [])
    store = {}

    def cell(v):
        if v is None:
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
            key = (self.name, column.strip())
            if key not in writes and len(writes) >= max_writes:
                raise ValueError("too many columns to write back (limit " + str(max_writes) + ")")
            texts = [cell(v) for v in items]
            total = sum(len(json.dumps(s, ensure_ascii=False)) + 1 for s in texts)
            for k, other in writes.items():
                if k != key:
                    total += sum(len(json.dumps(s, ensure_ascii=False)) + 1 for s in other)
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
    return json.dumps({"reads": list(__graphium_state["reads"]), "writes": writes})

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
    pyodide.globals.get("__graphium_setup")(JSON.stringify(tables || null), limits.writeRows, limits.writeCellChars, limits.writeTotalChars, limits.writes);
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
    } catch (e) {
      result.reads = [];
      result.writes = [];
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

function buildPage(rt: string, nonce: string): string {
  // < をエスケープして script の中の文字列として安全に埋め込む
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Python</title></head>
<body>
<script nonce="${nonce}">
(function () {
  var parent = window.parent;
  var RT = ${json(rt)};
  var WORKER_SOURCE = ${json(WORKER_SOURCE)};
  var LIMITS = { images: 8, imageBytes: 2 * 1024 * 1024, textBytes: 200 * 1024, writes: 20, writeRows: 50000, writeCellChars: 2000, writeTotalChars: 200 * 1024 };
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
        parent.postMessage({ type: "graphium:python-result", token: token, stdout: m.stdout, stderr: m.stderr, images: m.images, packages: m.packages, imported: m.imported, error: m.error, repr: m.repr, reads: m.reads, writes: m.writes }, "*");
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
  parent.postMessage({ type: "graphium:mcp-sandbox-ready", token: token }, "*");
  beat();
  setInterval(beat, 1000);
})();
</script>
</body></html>`;
}

app.get("/", (c) => {
  const origin = responseOrigin(c);
  const rt = `${origin}/python-runtime/${PYODIDE_VERSION}/`;
  const nonce = randomBytes(16).toString("base64");
  const csp = [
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
    // 他のサイトがこのページを枠に入れられないようにする（入れてよいのは画面のオリジンと Tauri の WebView だけ）
    `frame-ancestors ${origin} tauri://localhost http://tauri.localhost https://tauri.localhost`,
  ].join("; ");
  return new Response(buildPage(rt, nonce), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
});

export default app;
