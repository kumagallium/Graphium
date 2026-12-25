// /python-runtime/:file（Pyodide の配信）と /api/python-runtime（導入）。
// 外へ取りに行く部分は fetch を差し替える（実ネットワークには出ない）。

import { createHash } from "node:crypto";
import { mkdtempSync, existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPythonRuntime, PYODIDE_CORE_FILES, PYODIDE_VERSION } from "../services/python-runtime.js";
import { createPythonRuntimeFileRoutes } from "./python-runtime-files.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// 偽の公式配布物: 中核 6 つ（lock は numpy だけ載せる）と、パッケージ 1 つ
const WHEEL = "numpy-9.9.9-cp314-test.whl";
const WHEEL_BODY = "wheel-bytes";
const LOCK_BODY = JSON.stringify({ packages: { numpy: { file_name: WHEEL, sha256: sha(WHEEL_BODY) } } });
const BODIES: Record<string, string> = {
  "pyodide.mjs": "export const x = 1;",
  "pyodide.js": "var x = 1;",
  "pyodide.asm.mjs": "export const y = 2;",
  "pyodide.asm.wasm": "\0asm",
  "python_stdlib.zip": "zip",
  "pyodide-lock.json": LOCK_BODY,
  [WHEEL]: WHEEL_BODY,
};
const CORE = Object.fromEntries(Object.keys(PYODIDE_CORE_FILES).map((n) => [n, sha(BODIES[n])]));

let dir: string;
let fetchMock: ReturnType<typeof vi.fn>;
const BASE = "https://cdn.test/pyodide";
const V = PYODIDE_VERSION;

function makeFetch(overrides: Record<string, string> = {}) {
  return vi.fn(async (url: string | URL | Request) => {
    const name = String(url).slice(BASE.length + 1);
    const body = overrides[name] ?? BODIES[name];
    if (body === undefined) return new Response("nope", { status: 404 });
    return new Response(body);
  });
}

function setup(overrides: Record<string, string> = {}, rtOptions: Partial<Parameters<typeof createPythonRuntime>[0]> = {}) {
  fetchMock = makeFetch(overrides);
  const rt = createPythonRuntime({ dir: () => dir, baseUrl: BASE, core: CORE, fetch: fetchMock as unknown as typeof fetch, ...rtOptions });
  const app = createPythonRuntimeFileRoutes(rt);
  return { rt, app };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pyrt-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("固定値", () => {
  it("版と中核の 6 ファイル・SHA256 は固定", () => {
    expect(PYODIDE_VERSION).toBe("314.0.8");
    expect(Object.keys(PYODIDE_CORE_FILES).sort()).toEqual(
      ["pyodide-lock.json", "pyodide.asm.mjs", "pyodide.asm.wasm", "pyodide.js", "pyodide.mjs", "python_stdlib.zip"],
    );
    expect(PYODIDE_CORE_FILES["pyodide.mjs"]).toBe("1bb8cc14f9405aaa7cd4e00c12edd0a8539de9cc026618d6ee5a9663f367dc70");
    expect(PYODIDE_CORE_FILES["pyodide-lock.json"]).toBe("5dc2fc119108bc148c7457dc86e7675b5c87e1cafd420b9c34c1eaef7b36c010");
    for (const h of Object.values(PYODIDE_CORE_FILES)) expect(h).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("GET /python-runtime/<版>/:file", () => {
  it("未導入は中核も取りに行かず 404（lock の名前でも、パッケージも）", async () => {
    const { app } = setup();
    for (const name of ["pyodide.mjs", "pyodide-lock.json", WHEEL]) {
      expect((await app.request(`/${V}/${name}`)).status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("導入後", () => {
    async function installed() {
      const s = setup();
      s.rt.startInstall();
      await s.rt.installDone();
      expect(s.rt.getStatus().installed).toBe(true);
      fetchMock.mockClear();
      return s;
    }

    it("許可リスト外・.. ・パス区切り・変わった名前は 404（取得もしない）", async () => {
      const { app } = await installed();
      for (const name of ["evil.whl", "..", "%2e%2e", "..%2fpyodide.mjs", "a%2fb", "%5c..%5cx", "__proto__", "constructor", "pyodide.mjs.part", ".hidden", "numpy-9.9.9-cp314-test.whl%00"]) {
        const res = await app.request(`/${V}/${name}`);
        expect(res.status, name).toBe(404);
      }
      expect((await app.request(`/${V}/sub/pyodide.mjs`)).status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("中核は正しい Content-Type とヘッダーで返る", async () => {
      const { app } = await installed();
      const cases: [string, string][] = [
        ["pyodide.mjs", "text/javascript"],
        ["pyodide.js", "text/javascript"],
        ["pyodide.asm.mjs", "text/javascript"],
        ["pyodide.asm.wasm", "application/wasm"],
        ["pyodide-lock.json", "application/json"],
        ["python_stdlib.zip", "application/octet-stream"],
      ];
      for (const [name, type] of cases) {
        const res = await app.request(`/${V}/${name}`);
        expect(res.status, name).toBe(200);
        expect(res.headers.get("content-type")).toContain(type);
        expect(res.headers.get("access-control-allow-origin")).toBe("*");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        expect(res.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
        expect(res.headers.get("cache-control")).toContain("immutable");
        expect(res.status).not.toBe(302);
      }
      expect(await (await app.request(`/${V}/pyodide.mjs`)).text()).toBe(BODIES["pyodide.mjs"]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("lock の file_name のパッケージは初回に取って照合して置き、2 回目は取らない", async () => {
      const { app } = await installed();
      const res = await app.request(`/${V}/${WHEEL}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/octet-stream");
      expect(await res.text()).toBe(WHEEL_BODY);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toBe(`${BASE}/${WHEEL}`);
      await app.request(`/${V}/${WHEEL}`);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("同じパッケージの同時要求は取得 1 本にまとめる", async () => {
      const { app } = await installed();
      const rs = await Promise.all([app.request(`/${V}/${WHEEL}`), app.request(`/${V}/${WHEEL}`), app.request(`/${V}/${WHEEL}`)]);
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("パッケージの照合に失敗したら捨てて 502（置かない）", async () => {
      const s = await installed();
      fetchMock.mockImplementation(async () => new Response("tampered"));
      const res = await s.app.request(`/${V}/${WHEEL}`);
      expect(res.status).toBe(502);
      expect(existsSync(join(dir, WHEEL))).toBe(false);
      expect(readdirSync(dir).some((f) => f.endsWith(".part"))).toBe(false);
    });
  });
});

describe("導入（services/python-runtime）", () => {
  it("中核を取って照合に通ったものだけ置く。状態が installed になる", async () => {
    const { rt } = setup();
    expect(rt.getStatus()).toMatchObject({ installed: false, installing: false, error: null, version: PYODIDE_VERSION });
    rt.startInstall();
    expect(rt.getStatus().installing).toBe(true);
    await rt.installDone();
    expect(rt.getStatus()).toMatchObject({ installed: true, installing: false, error: null });
    // 取得先は固定の BASE の下の中核 6 つだけ
    expect(fetchMock.mock.calls.map((c) => String(c[0])).sort()).toEqual(
      Object.keys(CORE).map((n) => `${BASE}/${n}`).sort(),
    );
  });

  it("ハッシュが合わないファイルは捨てる（導入にならない・エラーが残る・.part も残らない）", async () => {
    const { rt } = setup({ "pyodide.asm.wasm": "tampered" });
    rt.startInstall();
    await rt.installDone();
    const st = rt.getStatus();
    expect(st.installed).toBe(false);
    expect(st.error).toMatch(/checksum/);
    expect(existsSync(join(dir, "pyodide.asm.wasm"))).toBe(false);
    expect(readdirSync(dir).some((f) => f.endsWith(".part"))).toBe(false);
  });
});

describe("版つき URL", () => {
  it("版が違う・版が無い URL は 404（導入済みでも）", async () => {
    const s = setup();
    s.rt.startInstall();
    await s.rt.installDone();
    expect((await s.app.request("/314.0.7/pyodide.mjs")).status).toBe(404);
    expect((await s.app.request("/latest/pyodide.mjs")).status).toBe(404);
    expect((await s.app.request("/pyodide.mjs")).status).toBe(404);
    expect((await s.app.request(`/${V}/pyodide.mjs`)).status).toBe(200);
  });
});

describe("パッケージ取得の守り", () => {
  // 名前ごとに別の wheel を持つ lock を作る
  const NAMES = Array.from({ length: 6 }, (_, i) => `pkg${i}-1.0-cp314-test.whl`);
  const bodies: Record<string, string> = { ...BODIES };
  const packages: Record<string, { file_name: string; sha256: string }> = {};
  NAMES.forEach((n, i) => {
    bodies[n] = `body-${i}`;
    packages[`pkg${i}`] = { file_name: n, sha256: sha(bodies[n]) };
  });
  bodies["pyodide-lock.json"] = JSON.stringify({ packages });
  const core = Object.fromEntries(Object.keys(PYODIDE_CORE_FILES).map((n) => [n, sha(bodies[n])]));

  async function installedWith(opts: Partial<Parameters<typeof createPythonRuntime>[0]>, getFetch: (url: string, signal?: AbortSignal | null) => Promise<Response>) {
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => getFetch(String(url), init?.signal));
    const rt = createPythonRuntime({ dir: () => dir, baseUrl: BASE, core, fetch: f as unknown as typeof fetch, ...opts });
    const app = createPythonRuntimeFileRoutes(rt);
    // 中核は即座に返す
    const plain = async (u: string) => new Response(bodies[u.slice(BASE.length + 1)] ?? "", { status: bodies[u.slice(BASE.length + 1)] === undefined ? 404 : 200 });
    const saved = f.getMockImplementation()!;
    f.mockImplementation(async (url: string | URL | Request) => plain(String(url)));
    rt.startInstall();
    await rt.installDone();
    f.mockImplementation(saved);
    f.mockClear();
    return { rt, app, f };
  }

  it("同時取得は 4 本まで。超えた分は待たせ、空きができたら進む", async () => {
    let running = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const { app, f } = await installedWith({}, async (u) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((r) => releases.push(r));
      running -= 1;
      return new Response(bodies[u.slice(BASE.length + 1)]);
    });
    const reqs = NAMES.map((n) => app.request(`/${V}/${n}`));
    await vi.waitFor(() => expect(releases.length).toBe(4));
    expect(f).toHaveBeenCalledTimes(4); // 残り 2 本は待っている
    releases.splice(0).forEach((r) => r());
    await vi.waitFor(() => expect(releases.length).toBe(2));
    releases.splice(0).forEach((r) => r());
    const res = await Promise.all(reqs);
    expect(res.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(peak).toBe(4);
  });

  it("失敗した名前は 5 分覚え、その間は取りに行かず 502。過ぎたらまた取りに行く", async () => {
    let now = 1_000_000;
    let fail = true;
    const { app, f } = await installedWith({ now: () => now }, async (u) =>
      fail ? new Response("tampered") : new Response(bodies[u.slice(BASE.length + 1)]),
    );
    const name = NAMES[0];
    expect((await app.request(`/${V}/${name}`)).status).toBe(502);
    expect(f).toHaveBeenCalledTimes(1);
    // 覚えている間は取りに行かない
    now += 4 * 60_000;
    expect((await app.request(`/${V}/${name}`)).status).toBe(502);
    expect(f).toHaveBeenCalledTimes(1);
    // ほかの名前には効かない
    expect((await app.request(`/${V}/${NAMES[1]}`)).status).toBe(502);
    expect(f).toHaveBeenCalledTimes(2);
    // 5 分過ぎたらやり直せる
    now += 2 * 60_000;
    fail = false;
    expect((await app.request(`/${V}/${name}`)).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("1 件の取得にはタイムアウトがある（既定 60 秒）。超えたら中断して 502", async () => {
    const { app } = await installedWith({ fetchTimeoutMs: 50 }, (_u, signal) =>
      new Promise<Response>((_res, rej) => signal?.addEventListener("abort", () => rej(new Error("aborted")))),
    );
    const res = await app.request(`/${V}/${NAMES[0]}`);
    expect(res.status).toBe(502);
  });

  it("既定値は 同時 4 本・タイムアウト 60 秒・失敗の記憶 5 分", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../services/python-runtime.ts", import.meta.url), "utf8");
    expect(src).toContain("maxConcurrent: 4");
    expect(src).toContain("fetchTimeoutMs: 60_000");
    expect(src).toContain("failureTtlMs: 5 * 60_000");
  });
});

// ── /api/python-runtime（Origin の関所は createApp 越し） ──

describe("/api/python-runtime", () => {
  const startInstall = vi.fn();
  const status = { installed: false, installing: false, progress: null, error: null, version: "314.0.8" };

  async function appWithMock() {
    vi.resetModules();
    vi.doMock("../services/python-runtime.js", async (orig) => ({
      ...(await orig<typeof import("../services/python-runtime.js")>()),
      pythonRuntime: {
        getStatus: () => ({ ...status }),
        startInstall: () => startInstall(),
        resolveFile: async () => null,
      },
    }));
    const { createApp } = await import("../app.js");
    return createApp({ mode: "node" });
  }

  const post = (app: { request: (u: string, i: RequestInit) => Response | Promise<Response> }, headers: Record<string, string> = {}) =>
    app.request("http://127.0.0.1:3001/api/python-runtime/install", {
      method: "POST",
      headers: { Host: "127.0.0.1:3001", "Content-Type": "application/json", ...headers },
      body: "{}",
    });

  beforeEach(() => startInstall.mockReset());
  afterEach(() => vi.doUnmock("../services/python-runtime.js"));

  it("他のサイトの Origin（と null）の導入は断る。取得は始まらない", async () => {
    const app = await appWithMock();
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1:9999"]) {
      const res = await post(app, { Origin: origin });
      expect(res.status, origin).toBe(403);
    }
    expect(startInstall).not.toHaveBeenCalled();
  });

  it("画面と同じオリジン・Origin なしは通って 202。本文は application/json だけ", async () => {
    const app = await appWithMock();
    expect((await post(app, { Origin: "http://127.0.0.1:3001" })).status).toBe(202);
    expect((await post(app)).status).toBe(202);
    expect(startInstall).toHaveBeenCalledTimes(2);
    const res = await post(app, { "Content-Type": "text/plain" });
    expect(res.status).toBe(415);
    expect(startInstall).toHaveBeenCalledTimes(2);
  });

  it("合言葉が設定されていれば、無しの導入・状態の読み出しは 401", async () => {
    process.env.GRAPHIUM_AUTH_TOKEN = "secret-token";
    try {
      const app = await appWithMock();
      expect((await post(app)).status).toBe(401);
      const res = await app.request("http://127.0.0.1:3001/api/python-runtime/status", { headers: { Host: "127.0.0.1:3001" } });
      expect(res.status).toBe(401);
      expect(startInstall).not.toHaveBeenCalled();
    } finally {
      delete process.env.GRAPHIUM_AUTH_TOKEN;
    }
  });

  it("GET /status は状態を返す", async () => {
    const app = await appWithMock();
    const res = await app.request("http://127.0.0.1:3001/api/python-runtime/status", { headers: { Host: "127.0.0.1:3001" } });
    expect(await res.json()).toEqual(status);
  });
});

// ── /python-sandbox ──

describe("/python-sandbox", () => {
  async function getSandbox(headers: Record<string, string> = {}, path = "/python-sandbox") {
    const { createApp } = await import("../app.js");
    return createApp({ mode: "node" }).request(`http://127.0.0.1:3001${path}`, { headers: { Host: "127.0.0.1:3001", ...headers } });
  }

  it("CSP: 通信と読み込みは <この応答のオリジン>/python-runtime/ だけ", async () => {
    const res = await getSandbox();
    const csp = res.headers.get("content-security-policy") ?? "";
    const RT = "http://127.0.0.1:3001/python-runtime/314.0.8/";
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain(`connect-src ${RT};`);
    expect(csp).toMatch(new RegExp(`script-src 'unsafe-eval' 'wasm-unsafe-eval' blob: ${RT.replace(/[/.]/g, "\\$&")} 'nonce-[A-Za-z0-9+/=]+'`));
    expect(csp).toContain("worker-src blob:");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("webrtc 'block'");
    expect(csp).not.toContain("'self'");
    expect(csp.replace(/frame-ancestors [^;]*/, "")).not.toMatch(/https:|http:(?!\/\/127)|\*/);
    // connect-src にほかの先はない
    const connect = csp.split("; ").find((d) => d.startsWith("connect-src "))!;
    expect(connect).toBe(`connect-src ${RT}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    // 他のサイトが枠に入れられない（画面のオリジンと Tauri の WebView だけ）
    expect(csp).toContain("frame-ancestors http://127.0.0.1:3001 tauri://localhost http://tauri.localhost https://tauri.localhost");
    expect(csp.split("; ").find((d) => d.startsWith("frame-ancestors "))).not.toMatch(/\*|https:\/\/(?!tauri)/);
  });

  it("クエリは受けない（許可先はサーバーが決める）", async () => {
    const res = await getSandbox({}, `/python-sandbox?connect=${encodeURIComponent("https://evil.example")}&resource=https://evil.example`);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).not.toContain("evil.example");
  });

  it("転送ヘッダーが複数あるときは右端（最後）の値を採る。左端はクライアントが書ける", async () => {
    const res = await getSandbox({ "X-Forwarded-Host": "evil.example, 127.0.0.1:5199", "X-Forwarded-Proto": "https, http" });
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src http://127.0.0.1:5199/python-runtime/314.0.8/");
    expect(csp).not.toContain("evil.example");
    expect(csp).toContain("frame-ancestors http://127.0.0.1:5199 ");
  });

  it("転送ヘッダーは形が正しいときだけ使い、不正な値は要求のオリジンに戻す", async () => {
    const ok = await getSandbox({ "X-Forwarded-Host": "127.0.0.1:5199", "X-Forwarded-Proto": "http" });
    expect(ok.headers.get("content-security-policy")).toContain("connect-src http://127.0.0.1:5199/python-runtime/314.0.8/");
    const bad = await getSandbox({ "X-Forwarded-Host": "evil.example; script-src *" });
    const csp = bad.headers.get("content-security-policy") ?? "";
    expect(csp).not.toContain("evil.example");
    expect(csp).toContain("connect-src http://127.0.0.1:3001/python-runtime/314.0.8/");
  });

  it("ページ: ノートの表は親から受けて Worker へ渡すだけ。読んだ表・書きたい内容は結果に載せて親へ返す（ページ自身は表に触れない）", async () => {
    const page = await (await getSandbox()).text();
    // 親 → ページ → Worker（表の写し）
    expect(page).toContain('data.tables && typeof data.tables === "object" ? data.tables : null');
    expect(page).toContain("worker.postMessage({ code: code, rt: RT, limits: LIMITS, tables: tables });");
    // Worker → ページ → 親（申告）。書くかどうかは親が決める
    expect(page).toContain("reads: m.reads, writes: m.writes, tableWrites: m.tableWrites }");
    expect(page).toContain("__graphium_setup");
    expect(page).toContain("__graphium_io");
    // 書き込みの上限は枠の側でも持つ（親でも検証する）
    expect(page).toContain("writes: 20, writeRows: 50000, writeCellChars: 2000, writeTotalChars: 200 * 1024, writeCols: 200");
    // 表ごとの書き込み（tables["名前"] = 値）: Python 側で受け、列ごとの書き込みと同じ申告に載せる
    expect(page).toContain('def __setitem__(self, name, value):');
    expect(page).toContain("table_writes");
  });

  it("ページ: ready + token・生きている印・WebRTC 潰し・1 回だけ受ける・nonce つきのスクリプト", async () => {
    const res = await getSandbox();
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)![1];
    const page = await res.text();
    expect(page).toContain(`<script nonce="${nonce}">`);
    expect(page).toContain("graphium:mcp-sandbox-ready");
    expect(page).toContain("graphium:mcp-sandbox-alive");
    expect(page).toContain("graphium:python-run");
    expect(page).toContain("graphium:python-result");
    expect(page).toContain("graphium:python-status");
    expect(page).toContain("if (ran) return;");
    expect(page).toContain("event.source !== parent");
    for (const n of ["RTCPeerConnection", "RTCDataChannel"]) expect(page).toContain(`"${n}"`);
    expect(page).toContain("importScripts(rt + ");
    // plt.show() の「表示できない」警告だけを抑える（利用者のほかの警告は抑えない）
    expect(page).toContain("FigureCanvasAgg is non-interactive");
    expect(page).toContain("category=UserWarning");
    // 利用者のコードの前に通信の口を塞ぐ（RT 宛て以外の fetch / XHR は即 TypeError。差し替えは書き換え不可）
    expect(page).toContain("Network access is not available in the Python block");
    expect(page).toContain("indexOf(rt) === 0");
    expect(page).toContain("XMLHttpRequest.prototype");
    expect(page).toContain("configurable: false");
    expect(page.indexOf("Network access is not available")).toBeLessThan(page.indexOf("globals.get(\\\"__graphium_run\\\")(code)"));
    for (const n of ["WebSocket", "EventSource"]) expect(page).toContain(`\\"${n}\\"`);
  });
});

describe("他のサイトに埋め込まれた要求", () => {
  async function installed() {
    const s = setup();
    s.rt.startInstall();
    await s.rt.installDone();
    fetchMock.mockClear();
    return s;
  }
  const get = (app: Awaited<ReturnType<typeof installed>>["app"], name: string, site?: string, dest?: string) =>
    app.request(`/${V}/${name}`, { headers: { ...(site ? { "Sec-Fetch-Site": site } : {}), ...(dest ? { "Sec-Fetch-Dest": dest } : {}) } });

  it("画像・枠・画面遷移・スクリプトでのパッケージ要求は 403 で、取得しない", async () => {
    const { app } = await installed();
    for (const site of ["cross-site", "same-site", "none"]) {
      for (const dest of ["image", "iframe", "document", "script", "style"]) {
        expect((await get(app, WHEEL, site, dest)).status, `${site} ${dest}`).toBe(403);
      }
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("隔離ページの Worker の形・same-origin・ヘッダーなしは通る", async () => {
    const { app } = await installed();
    expect((await get(app, "pyodide.js", "cross-site", "script")).status).toBe(200);
    expect((await get(app, "pyodide.asm.mjs", "cross-site", "script")).status).toBe(200);
    expect((await get(app, WHEEL, "cross-site", "empty")).status).toBe(200);
    expect((await get(app, WHEEL, "same-origin", "image")).status).toBe(200);
    expect((await get(app, WHEEL)).status).toBe(200);
  });
});
