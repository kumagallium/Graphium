// 画面用サーバー（panel-server.ts）の単体テスト。
// createApp().request では複数の Host・絶対形式のリクエスト行・待ち受けが試せないので、
// 純粋な handlePanelRequest と、実際に待ち受けて生のソケットで送る形の両方で見る。

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import panelOriginRoutes from "./routes/mcp-app-panel-origin.js";
import { PANEL_CLEAR_DONE_TYPE as CLIENT_CLEAR_TYPE } from "../features/mcp-apps/panel-frame.js";
import { PANEL_CLEAR_DONE_TYPE, buildPanelCsp, closeLazyPanelServerForTest, configureLazyPanelServer, ensurePanelServer, handlePanelRequest, normalizePanelHost, probePanelServer, startPanelServer, type PanelRequest } from "./panel-server.js";
import {
  getPanelRegistration,
  getPanelServerStatus,
  issuePanelNonce,
  registerPanelOrigin,
  rotatePanelOrigin,
  setPanelDataDir,
  setPanelServerStatus,
} from "./services/panel-origin.js";

// 画面用サーバーが使える状態で登録する（使えないと null になる）
function register(args: Parameters<typeof registerPanelOrigin>[0]) {
  return registerPanelOrigin(args)!;
}

const PORT = 29517;
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "panel-server-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  setPanelDataDir(mkdtempSync(join(dir, "d-")));
  setPanelServerStatus({ available: true, port: PORT });
});

function req(over: Partial<PanelRequest> & { host?: string | null; extra?: Record<string, string> } = {}): PanelRequest {
  const host = over.host === undefined ? "x" : over.host;
  const headers: Record<string, string> = { ...(host === null ? {} : { host }), ...(over.extra ?? {}) };
  const rawHeaders: string[] = [];
  for (const [k, v] of Object.entries(headers)) rawHeaders.push(k, v);
  return { method: "GET", target: "/", headers, rawHeaders, ...over } as PanelRequest;
}

function setup(decl: unknown = { connectDomains: ["https://api.example.com"], resourceDomains: ["https://cdn.example.com"] }) {
  const reg = register({ serverId: "srv-1", declaration: decl });
  const host = `${reg.label}.localhost:${PORT}`;
  const n = issuePanelNonce("srv-1")!;
  return { reg, host, n };
}

describe("normalizePanelHost", () => {
  it("小文字・末尾のドット・ポートを正規化し、ポートの不一致は断る", () => {
    expect(normalizePanelHost(`ABC.Localhost:${PORT}`, PORT)).toBe("abc.localhost");
    // 末尾のドットは外さず断る（別の名前として 404 にする）
    expect(normalizePanelHost(`abc.localhost.:${PORT}`, PORT)).toBeNull();
    expect(normalizePanelHost("abc.localhost", PORT)).toBeNull();
    expect(normalizePanelHost(`abc.localhost:${PORT + 1}`, PORT)).toBeNull();
    expect(normalizePanelHost(`abc.localhost..:${PORT}`, PORT)).toBeNull();
    expect(normalizePanelHost(`a b.localhost:${PORT}`, PORT)).toBeNull();
    expect(normalizePanelHost(undefined, PORT)).toBeNull();
  });
});

describe("Host の振り分け", () => {
  it("登録した乱数ホストの完全一致だけに隔離ページを返す（大文字は同じ Host、末尾のドットは 404）", () => {
    const { host, n } = setup();
    expect(handlePanelRequest(req({ host: host.replace(":", ".:"), target: `/?n=${n.nonce}` }), PORT).status).toBe(404);
    const res = handlePanelRequest(req({ host: host.toUpperCase(), target: `/?n=${n.nonce}` }), PORT);
    expect(res.status).toBe(200);
    expect(res.headers["Content-Type"]).toMatch(/^text\/html/);
    expect(res.body).toContain("graphium:mcp-sandbox-ready");
    expect(res.body).toContain(n.proof);
  });

  it("未登録の乱数・localhost・127.0.0.1・接頭辞つき・別のサフィックスは 404", () => {
    const { reg, n } = setup();
    for (const host of [
      `zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz.localhost:${PORT}`,
      `localhost:${PORT}`,
      `127.0.0.1:${PORT}`,
      `evil.${reg.label}.localhost:${PORT}`,
      `${reg.label}.localhost.evil.com:${PORT}`,
      `${reg.label}x.localhost:${PORT}`,
      `${reg.label}.tauri.localhost:${PORT}`,
    ]) {
      const res = handlePanelRequest(req({ host, target: `/?n=${n.nonce}` }), PORT);
      expect(res.status, host).toBe(404);
      expect(res.headers["Content-Type"]).toMatch(/^text\/plain/);
    }
  });

  it("X-Forwarded-Host は読まない", () => {
    const { host, n } = setup();
    const res = handlePanelRequest(req({ host: `localhost:${PORT}`, target: `/?n=${n.nonce}`, extra: { "x-forwarded-host": host } }), PORT);
    expect(res.status).toBe(404);
  });

  it("Host が複数・無い・絶対形式のリクエスト行は断る", () => {
    const { host, n } = setup();
    const dup: PanelRequest = {
      method: "GET",
      target: `/?n=${n.nonce}`,
      headers: { host },
      rawHeaders: ["Host", host, "host", `localhost:${PORT}`],
    };
    expect(handlePanelRequest(dup, PORT).status).toBe(400);
    expect(handlePanelRequest(req({ host: null, target: `/?n=${n.nonce}` }), PORT).status).toBe(400);
    expect(handlePanelRequest(req({ host, target: `http://${host}/?n=${n.nonce}` }), PORT).status).toBe(400);
    expect(handlePanelRequest(req({ host, target: `//evil.example/?n=${n.nonce}` }), PORT).status).toBe(400);
  });

  it("乱数を回すと古いホストは 404", () => {
    const { host } = setup();
    rotatePanelOrigin("srv-1");
    const n2 = issuePanelNonce("srv-1")!;
    expect(handlePanelRequest(req({ host, target: `/?n=${n2.nonce}` }), PORT).status).toBe(404);
  });
});

describe("応答の種類（Service Worker を登録させない）", () => {
  it("/ 以外・HEAD・OPTIONS・エラーはすべて text/plain ＋ nosniff。JS の MIME を返さない", () => {
    const { host, n } = setup();
    const cases: Array<Partial<PanelRequest>> = [
      { target: `/sw.js?n=${n.nonce}` },
      { target: `/index.js` },
      { target: `/api/models` },
      { target: `/%2e%2e/etc` },
      { target: `/?n=${n.nonce}`, method: "HEAD" },
      { target: `/?n=${n.nonce}`, method: "OPTIONS" },
      { target: `/?n=${n.nonce}`, method: "POST" },
      { target: `/` }, // nonce 無し
      { target: `/?n=short` },
    ];
    for (const c of cases) {
      const res = handlePanelRequest(req({ host, ...c }), PORT);
      expect(res.status, JSON.stringify(c)).toBeGreaterThanOrEqual(400);
      expect(res.headers["Content-Type"], JSON.stringify(c)).toMatch(/^text\/plain/);
      expect(res.headers["X-Content-Type-Options"]).toBe("nosniff");
      expect(res.headers["Content-Type"]).not.toMatch(/javascript|ecmascript/i);
    }
    // エラー（未登録 Host）も同じ
    const err = handlePanelRequest(req({ host: `nope.localhost:${PORT}` }), PORT);
    expect(err.headers["Content-Type"]).toMatch(/^text\/plain/);
    expect(err.headers["X-Content-Type-Options"]).toBe("nosniff");
  });

  it("Sec-Fetch-Dest が付いていて iframe でない要求は 404、iframe とヘッダー無しは通る", () => {
    const { host } = setup();
    for (const dest of ["document", "script", "worker", "serviceworker", "empty", "style", "frame", "embed"]) {
      const n = issuePanelNonce("srv-1")!;
      const res = handlePanelRequest(req({ host, target: `/?n=${n.nonce}`, extra: { "sec-fetch-dest": dest } }), PORT);
      expect(res.status, dest).toBe(404);
    }
    const n1 = issuePanelNonce("srv-1")!;
    expect(handlePanelRequest(req({ host, target: `/?n=${n1.nonce}`, extra: { "sec-fetch-dest": "iframe" } }), PORT).status).toBe(200);
    const n2 = issuePanelNonce("srv-1")!;
    expect(handlePanelRequest(req({ host, target: `/?n=${n2.nonce}` }), PORT).status).toBe(200);
  });

  it("nonce は一回限り。2 回目は 404", () => {
    const { host, n } = setup();
    expect(handlePanelRequest(req({ host, target: `/?n=${n.nonce}` }), PORT).status).toBe(200);
    expect(handlePanelRequest(req({ host, target: `/?n=${n.nonce}` }), PORT).status).toBe(404);
  });
});

describe("CSP と応答ヘッダー", () => {
  it("CSP は登録した宣言だけから組まれ、クエリ（connect= / resource= / csp=）に影響されない", () => {
    const { host, n } = setup();
    const evil = "connect=https://evil.example&resource=https://evil.example&csp=default-src%20*";
    const res = handlePanelRequest(req({ host, target: `/?n=${n.nonce}&${evil}` }), PORT);
    expect(res.status).toBe(200);
    const csp = res.headers["Content-Security-Policy"];
    expect(csp).not.toContain("evil");
    expect(csp).toContain("connect-src https://api.example.com;");
    expect(csp).toContain("frame-src https://cdn.example.com;");
    expect(csp).toContain("worker-src blob: https://cdn.example.com;");
    expect(csp).not.toContain("'self'");
    expect(csp).toContain("sandbox allow-scripts allow-same-origin allow-forms");
    for (const d of ["form-action 'none'", "webrtc 'block'", "base-uri 'none'", "default-src 'none'"]) expect(csp).toContain(d);
  });

  it("宣言が空なら connect-src・frame-src は 'none'", () => {
    const csp = buildPanelCsp({ declaration: { connectDomains: [], resourceDomains: [] }, parentOrigins: [] });
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("worker-src blob:;");
  });

  it("frame-ancestors は Tauri の 3 種と登録した親だけ（* を含まない）", () => {
    const csp = buildPanelCsp({ declaration: { connectDomains: [], resourceDomains: [] }, parentOrigins: ["http://localhost:5174"] });
    const fa = csp.split("; ").find((d) => d.startsWith("frame-ancestors"))!;
    expect(fa).toBe("frame-ancestors tauri://localhost http://tauri.localhost https://tauri.localhost http://localhost:5174");
    expect(fa).not.toContain("*");
  });

  it("宣言の規則に反する値は CSP に入らない", () => {
    const { host, n } = setup({
      connectDomains: ["http://plain.example.com", "https://localhost", "https://127.0.0.1", "https://10.0.0.1", "https://a.localhost", "https://*.*.example.com", "https://ok.example.com"],
      resourceDomains: ["https://tauri", "https://ipc", "https://127-0-0-1.nip.io"],
    });
    const csp = handlePanelRequest(req({ host, target: `/?n=${n.nonce}` }), PORT).headers["Content-Security-Policy"];
    expect(csp).toContain("connect-src https://ok.example.com;");
    const body = csp.replace(/; frame-ancestors .*$/, "");
    expect(body).not.toMatch(/localhost|127\.|10\.0|nip\.io|plain\.example|ipc|tauri\b(?!:)/);
  });

  it("Referrer-Policy・Origin-Agent-Cluster・Permissions-Policy・CORP・nosniff が付く", () => {
    const { host, n } = setup();
    const h = handlePanelRequest(req({ host, target: `/?n=${n.nonce}` }), PORT).headers;
    expect(h["Referrer-Policy"]).toBe("no-referrer");
    expect(h["Origin-Agent-Cluster"]).toBe("?1");
    expect(h["Cross-Origin-Resource-Policy"]).toBe("same-origin");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Permissions-Policy"]).toContain("camera=()");
    // document-domain は Chromium が廃止済みで警告になる。Origin-Agent-Cluster: ?1 が同じ守りを担う
    expect(h["Permissions-Policy"]).not.toContain("document-domain");
    expect(h["Origin-Agent-Cluster"]).toBe("?1");
  });
});

describe("掃除ページ（/clear。画面の保存領域を消す）", () => {
  it("完了の知らせの型は、親（panel-frame.ts）と同じ", () => {
    expect(PANEL_CLEAR_DONE_TYPE).toBe(CLIENT_CLEAR_TYPE);
  });

  it("登録済みホスト・一回限りの nonce でだけ返す。text/html・nosniff・CSP（通信も入れ子の枠も無し）・frame-ancestors", () => {
    const { host, n } = setup();
    const res = handlePanelRequest(req({ host, target: `/clear?n=${n.nonce}` }), PORT);
    expect(res.status).toBe(200);
    expect(res.headers["Content-Type"]).toContain("text/html");
    expect(res.headers["X-Content-Type-Options"]).toBe("nosniff");
    const csp = res.headers["Content-Security-Policy"];
    expect(csp).toContain("sandbox allow-scripts allow-same-origin");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toMatch(/frame-ancestors tauri:\/\/localhost/);
    // 消す対象を全部含み、proof を完了の知らせに付ける
    for (const w of ["localStorage", "sessionStorage", "indexedDB.databases", "caches.delete", "getDirectory", "getRegistrations", "graphium:panel-clear-done", "verify:"]) {
      expect(res.body).toContain(w);
    }
    // proof はページに載せない（消し終えたあとに /clear/proof で受け取る）
    expect(res.body).not.toContain(n.proof);
  });

  it("proof は /clear/proof で一回だけ・同じオリジンの fetch（dest が empty・site が same-origin）にだけ返す", () => {
    const { host, n } = setup();
    const url = `/clear/proof?n=${n.nonce}`;
    // 枠として開く・別サイトからの fetch・最上位は返さない（nonce は減らない）
    expect(handlePanelRequest(req({ host, target: url, extra: { "sec-fetch-dest": "iframe" } }), PORT).status).toBe(404);
    expect(handlePanelRequest(req({ host, target: url, extra: { "sec-fetch-dest": "empty", "sec-fetch-site": "cross-site" } }), PORT).status).toBe(404);
    const ok = handlePanelRequest(req({ host, target: url, extra: { "sec-fetch-dest": "empty", "sec-fetch-site": "same-origin" } }), PORT);
    expect(ok.status).toBe(200);
    expect(ok.headers["Content-Type"]).toContain("text/plain");
    expect(ok.body).toBe(n.proof);
    // 一回限り
    expect(handlePanelRequest(req({ host, target: url, extra: { "sec-fetch-dest": "empty", "sec-fetch-site": "same-origin" } }), PORT).status).toBe(404);
  });

  it("proof は別のホスト・未登録のホストへは返さない", () => {
    const { n } = setup();
    expect(handlePanelRequest(req({ host: `zzzzzzzzzzzzzzzzzzzzzzzzzz.localhost:${PORT}`, target: `/clear/proof?n=${n.nonce}` }), PORT).status).toBe(404);
  });

  it("nonce が無い・別のホスト・未登録のホスト・iframe 以外・HEAD や POST は返さない", () => {
    const { host, n } = setup();
    expect(handlePanelRequest(req({ host, target: "/clear" }), PORT).status).toBe(404);
    expect(handlePanelRequest(req({ host: `zzzzzzzzzzzzzzzzzzzzzzzzzz.localhost:${PORT}`, target: `/clear?n=${n.nonce}` }), PORT).status).toBe(404);
    expect(handlePanelRequest(req({ host: `localhost:${PORT}`, target: `/clear?n=${n.nonce}` }), PORT).status).toBe(404);
    const n2 = issuePanelNonce("srv-1")!;
    expect(handlePanelRequest(req({ host, target: `/clear?n=${n2.nonce}`, extra: { "sec-fetch-dest": "document" } }), PORT).status).toBe(404);
    const n3 = issuePanelNonce("srv-1")!;
    expect(handlePanelRequest(req({ host, method: "POST", target: `/clear?n=${n3.nonce}` }), PORT).status).toBe(405);
    expect(handlePanelRequest(req({ host, method: "POST", target: `/clear/proof?n=${n3.nonce}` }), PORT).status).toBe(405);
    expect(handlePanelRequest(req({ host, target: `/clear/x?n=${n3.nonce}` }), PORT).status).toBe(404);
  });

  it("乱数を回したあとの古いホストには返さない", () => {
    const { host } = setup();
    rotatePanelOrigin("srv-1");
    const n = issuePanelNonce("srv-1")!;
    expect(handlePanelRequest(req({ host, target: `/clear?n=${n.nonce}` }), PORT).status).toBe(404);
  });
});

describe("実際の待ち受け", () => {
  async function raw(port: number, payload: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const s = connect(port, "127.0.0.1", () => s.write(payload));
      let out = "";
      s.on("data", (d) => (out += d.toString()));
      s.on("end", () => resolve(out));
      s.on("close", () => resolve(out));
      s.on("error", reject);
      setTimeout(() => s.destroy(), 1500);
    });
  }

  it("起動・Host 振り分け・複数 Host と絶対形式は断る・閉じると使えない状態に戻る", async () => {
    const testPort = 29631;
    const close = await startPanelServer(String(testPort));
    try {
      expect(getPanelServerStatus()).toMatchObject({ available: true, port: testPort });
      const reg = register({ serverId: "live", declaration: {} });
      const host = `${reg.label}.localhost:${testPort}`;
      const n = issuePanelNonce("live")!;
      const ok = await raw(testPort, `GET /?n=${n.nonce} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      expect(ok).toMatch(/^HTTP\/1\.1 200/);
      expect(ok.toLowerCase()).toContain("content-security-policy");
      const dup = await raw(testPort, `GET / HTTP/1.1\r\nHost: ${host}\r\nHost: x\r\nConnection: close\r\n\r\n`);
      expect(dup).not.toMatch(/^HTTP\/1\.1 200/);
      const abs = await raw(testPort, `GET http://${host}/ HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      expect(abs).not.toMatch(/^HTTP\/1\.1 200/);
      const head = await raw(testPort, `HEAD / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      expect(head.toLowerCase()).toContain("content-type: text/plain");
    } finally {
      await close();
    }
    expect(getPanelServerStatus().available).toBe(false);
  });

  it("::1 を別のプログラムに取られていたら（EADDRINUSE）使えない状態に倒し、127.0.0.1 も閉じる", async () => {
    const squat = createServer((_q, r) => r.end("squat"));
    const up = await new Promise<boolean>((res) => {
      squat.once("error", () => res(false));
      squat.listen({ port: 29633, host: "::1" }, () => res(true));
    });
    if (!up) return; // IPv6 の無い環境では試せない
    try {
      const close = await startPanelServer("29633");
      expect(getPanelServerStatus()).toMatchObject({ available: false, reason: "EADDRINUSE" });
      await close();
      // 127.0.0.1 側は閉じている
      const free = await new Promise<boolean>((res) => {
        const t = createServer();
        t.once("error", () => res(false));
        t.listen({ port: 29633, host: "127.0.0.1" }, () => t.close(() => res(true)));
      });
      expect(free).toBe(true);
    } finally {
      await new Promise((r) => squat.close(r));
    }
  });

  it("自己プローブ: 自分の印を返さない相手（口を取った別のプログラム）には false", async () => {
    const squat = createServer((_q, r) => r.end("hello"));
    await new Promise<void>((r) => squat.listen({ port: 29634, host: "127.0.0.1" }, r));
    try {
      expect(await probePanelServer(29634, ["127.0.0.1"])).toBe(false);
    } finally {
      await new Promise((r) => squat.close(r));
    }
  });

  it("ポートが取れなければ例外にせず「使えない」を返す。PANEL_PORT=0 も使えない", async () => {
    const closeA = await startPanelServer("29632");
    try {
      const closeB = await startPanelServer("29632");
      expect(getPanelServerStatus()).toMatchObject({ available: false, port: null, reason: "EADDRINUSE" });
      await closeB();
    } finally {
      await closeA();
    }
    await (await startPanelServer("0"))();
    expect(getPanelServerStatus()).toMatchObject({ available: false, reason: "disabled" });
    await (await startPanelServer("abc"))();
    expect(getPanelServerStatus()).toMatchObject({ available: false, reason: "disabled" });
  });
});

describe("必要になったときだけ開く（遅延起動）", () => {
  const LAZY_PORT = 29571;
  const listening = (port: number) =>
    new Promise<boolean>((resolve) => {
      const s = connect(port, "127.0.0.1", () => {
        s.destroy();
        resolve(true);
      });
      s.on("error", () => resolve(false));
    });
  const reset = () => setPanelServerStatus({ available: false, port: null, reason: "not-started" });

  beforeEach(async () => {
    await closeLazyPanelServerForTest();
    reset();
    configureLazyPanelServer(String(LAZY_PORT));
  });
  afterAll(async () => {
    await closeLazyPanelServerForTest();
  });

  it("設定しただけでは listen しない。最初の ensure で開く", async () => {
    expect(await listening(LAZY_PORT)).toBe(false);
    expect(getPanelServerStatus().available).toBe(false);
    await ensurePanelServer();
    expect(await listening(LAZY_PORT)).toBe(true);
    expect(getPanelServerStatus()).toMatchObject({ available: true, port: LAZY_PORT });
  });

  it("同時に来た要求は 1 回の起動を待つ（二重に開かない。2 回目が EADDRINUSE で使えなくならない）", async () => {
    await Promise.all([ensurePanelServer(), ensurePanelServer(), ensurePanelServer()]);
    expect(getPanelServerStatus()).toMatchObject({ available: true, port: LAZY_PORT });
    // 開いたあとの呼び出しも何も起こさない
    await ensurePanelServer();
    expect(getPanelServerStatus().available).toBe(true);
  });

  it("ポートが取れなければ使えない（例外にしない）", async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(LAZY_PORT, "127.0.0.1", () => r()));
    try {
      await ensurePanelServer();
      expect(getPanelServerStatus().available).toBe(false);
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });

  it("GET /status は副作用なし: 開かない・登録簿を作らない・状態を返すだけ（設計 3.5(2) の「副作用のある GET」に当たらない）", async () => {
    setPanelDataDir(mkdtempSync(join(dir, "st-")));
    for (let i = 0; i < 3; i++) {
      const res = await panelOriginRoutes.request("/status");
      expect(await res.json()).toEqual({ available: false, port: null, state: "not-started" });
    }
    expect(await listening(LAZY_PORT)).toBe(false);
    expect(getPanelServerStatus().reason).toBe("not-started");
    // 登録簿のファイルも作らない
    expect(existsSync(join(dir, "panel-origins.json"))).toBe(false);
    // 開いたあとは ready、開けなかったときは unavailable
    await ensurePanelServer();
    expect(await (await panelOriginRoutes.request("/status")).json()).toEqual({ available: true, port: LAZY_PORT, state: "ready" });
  });

  it("開けなかったら /status は unavailable（開こうとはしない）", async () => {
    setPanelServerStatus({ available: false, port: null, reason: "EADDRINUSE" });
    expect(await (await panelOriginRoutes.request("/status")).json()).toEqual({ available: false, port: null, state: "unavailable" });
  });

  it("POST /register が窓口を開く（書き込み系だけが開く）", async () => {
    setPanelDataDir(mkdtempSync(join(dir, "rg-")));
    expect(await listening(LAZY_PORT)).toBe(false);
    const res = await panelOriginRoutes.request("/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serverId: "srv-r", declaration: {} }),
    });
    const j = (await res.json()) as { available: boolean; port: number; origin: string };
    expect(j.available).toBe(true);
    expect(j.port).toBe(LAZY_PORT);
    expect(await listening(LAZY_PORT)).toBe(true);
  });

  it("POST /close で閉じ、「まだ開いていない」に戻る。次の ensure が開き直す", async () => {
    await ensurePanelServer();
    expect(await listening(LAZY_PORT)).toBe(true);
    const res = await panelOriginRoutes.request("/close", { method: "POST" });
    expect(await res.json()).toEqual({ closed: true });
    expect(await listening(LAZY_PORT)).toBe(false);
    expect(getPanelServerStatus().reason).toBe("not-started");
    await ensurePanelServer();
    expect(await listening(LAZY_PORT)).toBe(true);
    // 開いていないときに閉じても何も起こらない
    await closeLazyPanelServerForTest();
    await panelOriginRoutes.request("/close", { method: "POST" });
  });

  it("窓口が開けないとき nonce・rotate は available:false と理由を返し、登録簿の行は残す。行が無ければ not-started", async () => {
    // 行が無い・開いていない → 消すものが無い（not-started）
    setPanelDataDir(mkdtempSync(join(dir, "nr-")));
    const post = (path: string, body: unknown) => panelOriginRoutes.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect(await (await post("/nonce", { serverId: "x" })).json()).toEqual({ available: false, reason: "not-started" });
    // 行がある状態で、ポートが塞がれていて開けない
    await ensurePanelServer();
    registerPanelOrigin({ serverId: "srv-1", declaration: {} });
    await closeLazyPanelServerForTest();
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(LAZY_PORT, "127.0.0.1", () => r()));
    try {
      reset();
      configureLazyPanelServer(String(LAZY_PORT));
      const n = (await (await post("/nonce", { serverId: "srv-1" })).json()) as { available: boolean; reason?: string };
      expect(n.available).toBe(false);
      expect(n.reason).toBe("EADDRINUSE");
      const r = (await (await post("/rotate", { serverId: "srv-1" })).json()) as { available: boolean; reason?: string };
      expect(r.available).toBe(false);
      // 行は残っている
      expect(getPanelRegistration("srv-1")).not.toBeNull();
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });

  it("登録が無い人の nonce・rotate・prune では開かない", async () => {
    const app = panelOriginRoutes;
    for (const [path, body] of [
      ["/nonce", { serverId: "x" }],
      ["/rotate", { serverId: "x" }],
      ["/prune", { serverIds: ["a"] }],
    ] as const) {
      await app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }
    expect(await listening(LAZY_PORT)).toBe(false);
  });

  it("登録簿に行がある（以前に画面を使った）なら、nonce・rotate でも開く", async () => {
    setPanelDataDir(mkdtempSync(join(dir, "lz-")));
    // 行を作るには窓口が要るので、いったん開いて登録してから閉じ、未起動に戻す
    await ensurePanelServer();
    registerPanelOrigin({ serverId: "srv-1", declaration: {} });
    await closeLazyPanelServerForTest();
    reset();
    configureLazyPanelServer(String(LAZY_PORT));
    expect(await listening(LAZY_PORT)).toBe(false);
    const res = await panelOriginRoutes.request("/nonce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serverId: "srv-1" }) });
    expect(res.status).toBe(200);
    expect(await listening(LAZY_PORT)).toBe(true);
  });
});
