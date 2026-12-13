// MCP Apps の画面用サーバー（固定ポート P。本体の API とは別のポート・別のリスナー）。
// 設計: docs/internal/mcp-app-panel-origin-design-2026-12.md §3.3。
//
// 守り:
//   - Host で振り分ける。登録済みの <乱数>.localhost:P と完全一致する Host だけに隔離ページを返し、残りは 404。
//     Host は生のヘッダーを正規化して見る（小文字・末尾のドット・ポート）。Host が複数・絶対形式のリクエスト行は断る。
//     X-Forwarded-Host は読まない
//   - 返すのは GET /（隔離ページ）と GET /clear（保存領域の掃除ページ）だけ。それ以外のパス・メソッド・エラーはすべて text/plain ＋ nosniff。
//     application/javascript 系を一切作らない（Service Worker を登録させない）
//   - Sec-Fetch-Dest が付いていて iframe でない要求は 404（最上位で開かせない）
//   - CSP は鍵に登録した宣言から組み立てる（クエリを読まない）
//   - /api も静的ファイルも置かない。本体の API とはルートを共有しない
//   - 待ち受けはループバックだけ（127.0.0.1 と、取れれば ::1）。Docker で本体が 0.0.0.0 でもここは広げない
//
// Hono ではなく node:http を直に使う。複数の Host ヘッダー（rawHeaders）と絶対形式のリクエスト行は
// Request に変換されると見えなくなるため。

import { randomBytes } from "node:crypto";
import { createServer, get as httpGet, type IncomingHttpHeaders, type Server } from "node:http";
import { buildSandboxPage } from "./routes/mcp-app-sandbox.js";
import {
  TAURI_PARENT_ORIGINS,
  computePanelProof,
  consumePanelNonce,
  peekPanelNonce,
  findPanelByHostname,
  getPanelServerStatus,
  resolvePanelPort,
  setPanelServerStatus,
  type PanelRegistration,
} from "./services/panel-origin.js";

export type PanelRequest = {
  method: string;
  /** リクエスト行の対象（req.url）。絶対形式なら http://... で来る */
  target: string;
  headers: IncomingHttpHeaders;
  rawHeaders: string[];
};
export type PanelResponse = { status: number; headers: Record<string, string>; body: string };

/** 画面用ポートの Host を正規化する。形が違えば null（ポートは待ち受けのポートと完全一致が必要） */
export function normalizePanelHost(raw: string | undefined, port: number): string | null {
  if (typeof raw !== "string") return null;
  const m = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(raw.trim());
  if (!m) return null;
  if (Number(m[2]) !== port) return null;
  // 末尾のドット（FQDN 表記）は正規化で外さず、通さない（登録した名前と文字列として完全一致させる）
  const name = m[1].toLowerCase();
  if (name === "" || name.endsWith(".") || name.includes("..")) return null;
  return name;
}

const BASE_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function plain(status: number, text: string): PanelResponse {
  return { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" }, body: text };
}

/** 宣言から組む CSP。クエリ・リクエストの値は一切混ぜない */
export function buildPanelCsp(reg: Pick<PanelRegistration, "declaration" | "parentOrigins">): string {
  const { connectDomains, resourceDomains } = reg.declaration;
  const res = resourceDomains.length > 0 ? ` ${resourceDomains.join(" ")}` : "";
  const ancestors = [...new Set([...TAURI_PARENT_ORIGINS, ...reg.parentOrigins])].join(" ");
  return [
    // 枠の属性が落ちても popups・top-navigation を開かない。allow-same-origin は専用オリジン（乱数ホスト）だから許す
    "sandbox allow-scripts allow-same-origin allow-forms",
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:${res}`,
    `style-src 'unsafe-inline' blob: data:${res}`,
    `img-src data: blob:${res}`,
    `font-src data: blob:${res}`,
    `media-src data: blob:${res}`,
    // 'self' は付けない（ネットワーク URL の Worker は作成元の CSP に縛られない）
    `worker-src blob:${res}`,
    `connect-src ${connectDomains.length > 0 ? connectDomains.join(" ") : "'none'"}`,
    // 入れ子の iframe は宣言した resource だけ
    `frame-src ${resourceDomains.length > 0 ? resourceDomains.join(" ") : "'none'"}`,
    "form-action 'none'",
    "webrtc 'block'",
    "base-uri 'none'",
    `frame-ancestors ${ancestors}`,
  ].join("; ");
}

// 宣言の無い機能は空。clipboard-write だけ、枠の allow 属性（PANEL_ALLOW）と同じく自分に許す
const PERMISSIONS_POLICY = [
  "camera=()",
  "microphone=()",
  "geolocation=()",
  "clipboard-read=()",
  "clipboard-write=(self)",
  "payment=()",
  "usb=()",
  "serial=()",
  "bluetooth=()",
  "hid=()",
  "display-capture=()",
  "midi=()",
  "accelerometer=()",
  "gyroscope=()",
  "magnetometer=()",
].join(", ");

/** 掃除ページ（「画面の保存領域を消す」）の完了を親へ知らせるメッセージの型（親は panel-origin-client.ts） */
export const PANEL_CLEAR_DONE_TYPE = "graphium:panel-clear-done";

/**
 * 掃除ページの HTML。この専用オリジンの localStorage・sessionStorage・IndexedDB（全部）・Cache API・OPFS・
 * Service Worker の登録を消してから、親へ { type, ok, failed, proof } を知らせる。
 * 親は見えない枠でこれを開き、完了を受けてから乱数を回す（古いホストは 404 になり、あとから消せなくなるため）
 */
export function buildClearPage(): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>clear</title></head>
<body>
<script>
(function () {
  var failed = [];
  var step = function (name, fn) {
    return Promise.resolve().then(fn).catch(function () { failed.push(name); });
  };
  var withTimeout = function (p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms); })]);
  };
  var deleteDb = function (name) {
    return new Promise(function (resolve, reject) {
      var r = indexedDB.deleteDatabase(name);
      r.onsuccess = function () { resolve(); };
      r.onerror = function () { reject(r.error); };
      r.onblocked = function () { resolve(); };
    });
  };
  var emptyDir = function (dir) {
    return (async function () {
      var names = [];
      for await (var k of dir.keys()) names.push(k);
      for (var i = 0; i < names.length; i++) await dir.removeEntry(names[i], { recursive: true });
    })();
  };
  var nonce = new URLSearchParams(location.search).get("n") || "";
  // 消したあとの再確認。残っていれば failed に入れる（ok にしない）
  var verify = function () {
    return step("verify", function () {
      if (localStorage.length !== 0) failed.push("verify:localStorage");
      if (sessionStorage.length !== 0) failed.push("verify:sessionStorage");
      return Promise.all([
        indexedDB.databases().then(function (l) { if (l.length !== 0) failed.push("verify:indexedDB"); }),
        caches.keys().then(function (k) { if (k.length !== 0) failed.push("verify:cache"); }),
        navigator.storage.getDirectory().then(function (d) {
          return (async function () { var n = 0; for await (var k of d.keys()) n++; if (n !== 0) failed.push("verify:opfs"); })();
        })
      ]);
    });
  };
  Promise.all([
    step("localStorage", function () { localStorage.clear(); }),
    step("sessionStorage", function () { sessionStorage.clear(); }),
    step("indexedDB", function () {
      if (!indexedDB.databases) throw new Error("no databases()");
      return withTimeout(indexedDB.databases().then(function (list) {
        return Promise.all(list.map(function (d) { return d.name ? deleteDb(d.name) : null; }));
      }), 5000);
    }),
    step("cache", function () {
      return caches.keys().then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); });
    }),
    step("opfs", function () {
      return navigator.storage.getDirectory().then(emptyDir);
    }),
    step("serviceWorker", function () {
      return navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); });
    })
  ]).then(verify).then(function () {
    // proof はここで初めて受け取る（ページの HTML には載せない）。取れなければ空で知らせる（親は失敗として扱う）
    return fetch("/clear/proof?n=" + encodeURIComponent(nonce), { credentials: "omit", cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : ""; })
      .catch(function () { return ""; });
  }).then(function (proof) {
    window.parent.postMessage({ type: ${JSON.stringify(PANEL_CLEAR_DONE_TYPE)}, ok: failed.length === 0, failed: failed, proof: proof }, "*");
  });
})();
</script>
</body></html>`;
}

/** 掃除ページの CSP。何も読み込まず、どこへも通信せず、入れ子の枠も作らない。親は本体のオリジンだけ */
export function buildClearCsp(reg: Pick<PanelRegistration, "parentOrigins">): string {
  const ancestors = [...new Set([...TAURI_PARENT_ORIGINS, ...reg.parentOrigins])].join(" ");
  return [
    "sandbox allow-scripts allow-same-origin",
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    // proof を取る /clear/proof（同じオリジン）だけ通す
    "connect-src 'self'",
    "frame-src 'none'",
    "form-action 'none'",
    "webrtc 'block'",
    "base-uri 'none'",
    `frame-ancestors ${ancestors}`,
  ].join("; ");
}

const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** 1 件の要求を処理する（純粋関数。待ち受けから切り離してテストする） */
export function handlePanelRequest(req: PanelRequest, port: number): PanelResponse {
  // Host が複数・無い → 断る（先頭だけ見て通す、をしない）
  const hostCount = req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === "host").length;
  if (hostCount !== 1) return plain(400, "Bad request");
  // 絶対形式（GET http://x/ HTTP/1.1）・authority 形式・* は断る。パスは / から始まり、// で始めない
  if (!req.target.startsWith("/") || req.target.startsWith("//")) return plain(400, "Bad request");

  // 最上位で開かせない。ヘッダーの無い要求は通す（古い環境・非ブラウザ。HMAC と Host の一致が別に守る）。
  // 例外: 掃除ページが自分の処理のあとで proof を取る /clear/proof は、同じオリジンの fetch（dest が empty）だけ
  const dest = req.headers["sec-fetch-dest"];
  const rawPath = req.target.split("?")[0];
  if (rawPath === "/clear/proof") {
    if (dest !== undefined && dest !== "empty") return plain(404, "Not found");
    const site = req.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin") return plain(404, "Not found");
  } else if (dest !== undefined && dest !== "iframe") return plain(404, "Not found");

  const hostname = normalizePanelHost(req.headers.host, port);
  const reg = hostname ? findPanelByHostname(hostname) : null;
  if (!hostname || !reg) return plain(404, "Not found");

  const qIndex = req.target.indexOf("?");
  const path = qIndex === -1 ? req.target : req.target.slice(0, qIndex);
  const query = qIndex === -1 ? "" : req.target.slice(qIndex + 1);
  if (path !== "/" && path !== "/clear" && path !== "/clear/proof") return plain(404, "Not found");
  if (req.method !== "GET") return plain(405, "Method not allowed");

  // 一回限りの nonce（?n=）。無い・使用済み・期限切れは 404。CSP には影響しない
  const n = new URLSearchParams(query).get("n");
  if (!n || !NONCE_RE.test(n)) return plain(404, "Not found");

  // 掃除ページ: 登録済みホスト・有効な nonce でだけ返す（同じ守り）。nonce はここでは使い切らず、proof も載せない。
  // proof は、ページが消し終えて再確認したあとに /clear/proof で受け取る（同じオリジンの別の枠は nonce を知らないので取れない）
  if (path === "/clear") {
    if (!peekPanelNonce(n, hostname)) return plain(404, "Not found");
    return {
      status: 200,
      headers: {
        ...BASE_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": buildClearCsp(reg),
        "Origin-Agent-Cluster": "?1",
        "X-DNS-Prefetch-Control": "off",
      },
      body: buildClearPage(),
    };
  }

  const proof = consumePanelNonce(n, hostname);
  if (!proof) return plain(404, "Not found");
  if (path === "/clear/proof") return { status: 200, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" }, body: proof };

  return {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": buildPanelCsp(reg),
      "Origin-Agent-Cluster": "?1",
      "Permissions-Policy": PERMISSIONS_POLICY,
      "X-DNS-Prefetch-Control": "off",
    },
    body: buildSandboxPage(proof),
  };
}

// 起動直後の自己プローブ用の印。自分だけが知る乱数で、確認後は無効にする（外から推測できない）
let probeToken: string | null = null;
const PROBE_PREFIX = "/.graphium-panel-probe/";

function toServer(port: number, log: (msg: string) => void): Server {
  const server = createServer((req, res) => {
    let out: PanelResponse;
    try {
      if (probeToken && req.method === "GET" && req.url === `${PROBE_PREFIX}${probeToken}`) {
        out = plain(200, computePanelProof(probeToken, "probe"));
        res.writeHead(out.status, out.headers);
        res.end(out.body);
        return;
      }
      out = handlePanelRequest(
        { method: req.method ?? "GET", target: req.url ?? "", headers: req.headers, rawHeaders: req.rawHeaders },
        port,
      );
    } catch {
      out = plain(500, "Error");
    }
    res.writeHead(out.status, out.headers);
    res.end(req.method === "HEAD" ? undefined : out.body);
  });
  // listen 後の error（接続まわり）でプロセスを落とさない。ログだけ残す
  server.on("error", (e) => log(`panel server error: ${(e as NodeJS.ErrnoException).code ?? e.message}`));
  server.on("clientError", (_e, socket) => {
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    else socket.destroy();
  });
  return server;
}

/** 自分の口に自分で繋ぎ、自分の印が返るか確かめる。別のプログラムが同じ口を取っていれば返らない */
function probeOne(host: string, port: number, token: string): Promise<boolean> {
  return new Promise((resolve) => {
    const expected = computePanelProof(token, "probe");
    const req = httpGet({ host, port, path: `${PROBE_PREFIX}${token}`, timeout: 2000, agent: false, headers: { Host: `probe.localhost:${port}` } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => (body += d));
      res.on("end", () => resolve(res.statusCode === 200 && body === expected));
      res.on("error", () => resolve(false));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

export async function probePanelServer(port: number, hosts: string[]): Promise<boolean> {
  probeToken = randomBytes(24).toString("base64url");
  try {
    const results = await Promise.all(hosts.map((h) => probeOne(h, port, probeToken as string)));
    return results.every(Boolean);
  } finally {
    probeToken = null;
  }
}

// IPv6 が無いだけのときの失敗。これ以外（使用中・権限など）は「使えない」に倒す
const NO_IPV6_CODES = new Set(["EADDRNOTAVAIL", "EAFNOSUPPORT"]);

function listenOn(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error) => reject(e);
    server.once("error", onError);
    server.listen({ port, host }, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

/**
 * 画面用サーバーを起動する。取れなければ待ち受けを諦め、状態を「使えない」にして戻る（例外にしない。
 * 枠は今の不透明な枠のまま動く）。戻り値は閉じる関数
 */
export async function startPanelServer(
  env: string | undefined = process.env.PANEL_PORT,
  log: (msg: string) => void = () => {},
): Promise<() => Promise<void>> {
  const port = resolvePanelPort(env);
  if (port === null) {
    setPanelServerStatus({ available: false, port: null, reason: "disabled" });
    log("panel server disabled (PANEL_PORT)");
    return async () => {};
  }
  const close = (s: Server) => new Promise<void>((r) => s.close(() => r()));
  const fail = async (reason: string, ...servers: Server[]) => {
    for (const s of servers) if (s.listening) await close(s);
    setPanelServerStatus({ available: false, port: null, reason });
    log(`panel server unavailable on ${port}: ${reason}`);
    return async () => {};
  };
  const v4 = toServer(port, log);
  try {
    await listenOn(v4, port, "127.0.0.1");
  } catch (e) {
    return fail((e as NodeJS.ErrnoException).code ?? "error", v4);
  }
  // *.localhost は ::1 へ解決される環境がある。IPv6 が無い（EADDRNOTAVAIL・EAFNOSUPPORT）ときだけ v4 だけで続ける。
  // 使用中（別のプログラムが ::1 を取っている）・権限不足などは、中継・横取りを疑って「使えない」に倒す
  const v6 = toServer(port, log);
  let v6Up = false;
  try {
    await listenOn(v6, port, "::1");
    v6Up = true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "error";
    if (!NO_IPV6_CODES.has(code)) return fail(code, v4, v6);
  }
  // 自己プローブ: 繋いだ先が本当に自分か。Windows で後から同じ口を奪えるかは未確認（起動時の確認だけ）
  if (!(await probePanelServer(port, v6Up ? ["127.0.0.1", "::1"] : ["127.0.0.1"]))) {
    return fail("probe-failed", v4, v6);
  }
  setPanelServerStatus({ available: true, port });
  log(`panel server listening on 127.0.0.1:${port}${v6Up ? " and [::1]" : ""}`);
  return async () => {
    setPanelServerStatus({ available: false, port: null, reason: "closed" });
    await close(v4);
    if (v6Up) await close(v6);
  };
}

// ---- 必要になったときだけ開く ----
// 起動時には listen しない。画面を使う側（/api/mcp-apps/panel-origin の status・register など）が初めて呼ばれたときに
// 1 回だけ開き（自己プローブ・IPv6 の判定もそのとき）、以後はプロセスが終わるまで保つ。同時に来た要求は同じ 1 回を待つ。
// MCP の画面を使わない人には窓口が開かない。取れなければ「使えない」のまま（再試行しない。画面は不透明な枠で動く）
let lazyConfig: { env: string | undefined; log: (msg: string) => void } = { env: undefined, log: () => {} };
let lazyStart: Promise<() => Promise<void>> | null = null;

/** 起動時に 1 度（ポート・ログの設定だけ。listen はしない） */
export function configureLazyPanelServer(env: string | undefined, log: (msg: string) => void = () => {}): void {
  lazyConfig = { env, log };
  lazyStart = null;
}

/** 窓口を開く（初回だけ実際に開き、同時の呼び出しは同じ Promise を待つ）。失敗しても例外にしない */
export function ensurePanelServer(): Promise<void> {
  // 状態がもう「未起動」でないなら（別の経路で決まっている）、ここでは開かない
  if (!lazyStart && getPanelServerStatus().reason !== "not-started") return Promise.resolve();
  if (!lazyStart) {
    lazyStart = startPanelServer(lazyConfig.env, lazyConfig.log).catch((e) => {
      lazyConfig.log(`panel server failed: ${e instanceof Error ? e.message : String(e)}`);
      return async () => {};
    });
  }
  return lazyStart.then(() => {});
}

/** 開いた窓口を閉じて「まだ開いていない」に戻す（次の ensure が開き直す）。開いていなければ何もしない */
export async function closePanelServer(): Promise<void> {
  const p = lazyStart;
  if (!p) return;
  lazyStart = null;
  await (await p)();
  setPanelServerStatus({ available: false, port: null, reason: "not-started" });
}

/** テスト用: 開いた窓口を閉じて、未起動に戻す */
export const closeLazyPanelServerForTest = closePanelServer;

export { getPanelServerStatus };
