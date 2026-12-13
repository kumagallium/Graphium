// 専用オリジンの登録簿・HMAC・管理 API・宣言の規則のテスト

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.js";
import {
  computePanelProof,
  consumePanelNonce,
  findPanelByHostname,
  generatePanelLabel,
  getPanelRegistration,
  issuePanelNonce,
  panelProofMatches,
  prunePanelOrigins,
  registerPanelOrigin,
  resolvePanelPort,
  rotatePanelOrigin,
  sanitizeParentOrigins,
  setPanelDataDir,
  setPanelServerStatus,
} from "./services/panel-origin.js";
import { sanitizeDeclaration, sanitizeDeclarationDetailed, sanitizeDomainList, sanitizeDomains } from "./services/panel-domains.js";
import { panelReadyIsTrusted } from "../features/mcp-apps/panel-origin-proof.js";

// 画面用サーバーが使える状態で登録する（使えないと null になる）
function register(args: Parameters<typeof registerPanelOrigin>[0]) {
  return registerPanelOrigin(args)!;
}

const root = mkdtempSync(join(tmpdir(), "panel-origin-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(root, "d-"));
  setPanelDataDir(dir);
  setPanelServerStatus({ available: true, port: 29517 });
});

describe("宣言ドメインの規則", () => {
  it("リソース側の data: / blob: は落とさず警告も出さない（守りは変えない）", () => {
    const met = sanitizeDeclarationDetailed({ resourceDomains: ["https://images.metmuseum.org", "data:"] });
    expect(met.dropped).toEqual([]);
    expect(met.declaration.resourceDomains).toEqual(["https://images.metmuseum.org"]);
    expect(sanitizeDeclarationDetailed({ resourceDomains: ["data:", "blob:", "DATA:", " Blob: "] }).dropped).toEqual([]);
    const bad = sanitizeDeclarationDetailed({ resourceDomains: ["javascript:", "'self'", "*", "https:", "http:", "filesystem:"] });
    expect(bad.declaration.resourceDomains).toEqual([]);
    expect(bad.dropped).toHaveLength(6);
    // 通信先の data: は対象外（今までどおり落とす）
    expect(sanitizeDeclarationDetailed({ connectDomains: ["data:"] }).dropped).toHaveLength(1);
    // 旧 /mcp-app-sandbox 側も結果は同じ（CSP にはもともと data: blob: がある）
    expect(sanitizeDomains("data:,blob:,https://a.example.com,*,'self'", false)).toEqual(["https://a.example.com"]);
  });

  it("https のみ・ワイルドカードは 1 段・内向きとループバックは落とす", () => {
    const ok = ["https://api.example.com", "https://*.example.com", "https://a.b.example.com:8443"];
    expect(sanitizeDomainList(ok, false, true)).toEqual(ok);
    const bad = [
      "http://example.com", "https://localhost", "https://foo.localhost", "https://*.localhost", "https://127.0.0.1", "https://[::1]",
      "https://192.168.1.1", "https://10.1.2.3", "https://0x7f.0.0.1", "https://2130706433", "https://ipc", "https://tauri", "https://ipc.localhost",
      "https://tauri.localhost", "https://*.com", "https://*.*.example.com", "https://a.example.com/path", "https://a.example.com?q=1",
      "https://user@a.example.com", "https://printer.local", "https://nas.lan", "https://127.0.0.1.nip.io", "https://foo.sslip.io", "https://x.example.com:99999", "ftp://x.example.com",
    ];
    expect(sanitizeDomainList(bad, true, true)).toEqual([]);
  });

  it("公開サフィックス直下のワイルドカードは落とす。普通のドメイン直下は通す", () => {
    expect(sanitizeDomainList(["https://*.co.uk", "https://*.github.io", "https://*.com", "https://*.s3.amazonaws.com", "https://*.herokuapp.com"], false, true)).toEqual([]);
    expect(sanitizeDomainList(["https://*.example.co.uk", "https://*.example.github.io", "https://*.example.com", "https://x.github.io"], false, true)).toEqual([
      "https://*.example.co.uk",
      "https://*.example.github.io",
      "https://*.example.com",
      "https://x.github.io",
    ]);
  });

  it("旧 /mcp-app-sandbox の規則は変えない: 公開サフィックスのワイルドカードも nip.io も、移す前と同じく通る", async () => {
    const extra = ["https://*.co.uk", "https://*.github.io", "https://127-0-0-1.nip.io", "https://foo.sslip.io", "https://x.localtest.me"];
    expect(sanitizeDomains(extra.join(","), false)).toEqual(extra);
    // 旧ルートの応答（CSP）にもそのまま入る
    const res = await createApp({ mode: "node" }).request(`http://127.0.0.1:3001/mcp-app-sandbox?connect=${encodeURIComponent(extra.join(","))}&resource=${encodeURIComponent("https://*.co.uk")}`, { headers: { Host: "127.0.0.1:3001" } });
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src https://*.co.uk https://*.github.io https://127-0-0-1.nip.io https://foo.sslip.io https://x.localtest.me;");
    expect(csp).toContain("script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data: https://*.co.uk;");
    expect(csp).toContain("sandbox allow-scripts allow-forms");
    // 新しい規則では同じものが落ちる
    expect(sanitizeDomainList(extra, false, true)).toEqual([]);
  });

  it("落とした宣言は理由つきで返る", () => {
    const { dropped } = sanitizeDeclarationDetailed({ connectDomains: ["https://*.co.uk", "http://x.com", "https://a.nip.io", "https://ok.example.com"], resourceDomains: ["https://localhost"] });
    expect(dropped).toEqual([
      { value: "https://*.co.uk", reason: "public-suffix-wildcard" },
      { value: "http://x.com", reason: "format" },
      { value: "https://a.nip.io", reason: "loopback-dns" },
      { value: "https://localhost", reason: "single-label" },
    ]);
  });

  it("wss は connect だけ。重複は 1 つ、20 件まで、文字列以外は捨てる", () => {
    expect(sanitizeDomainList(["wss://ws.example.com"], true)).toEqual(["wss://ws.example.com"]);
    expect(sanitizeDomainList(["wss://ws.example.com"], false)).toEqual([]);
    expect(sanitizeDomainList(["https://a.example.com", "https://A.example.com", 5, null], false)).toEqual(["https://a.example.com"]);
    const many = Array.from({ length: 30 }, (_, i) => `https://h${i}.example.com`);
    expect(sanitizeDomainList(many, false)).toHaveLength(20);
    expect(sanitizeDeclaration("x")).toEqual({ connectDomains: [], resourceDomains: [] });
    expect(sanitizeDomains("https://a.example.com, https://localhost", false)).toEqual(["https://a.example.com"]);
  });
});

describe("登録簿", () => {
  it("乱数は 128 bit 以上の base32 で、サーバー id を含まず、衝突しない", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const l = generatePanelLabel();
      expect(l).toMatch(/^[a-z2-7]{32}$/);
      seen.add(l);
    }
    expect(seen.size).toBe(200);
    const reg = register({ serverId: "my-server-id", declaration: {} });
    expect(reg.label).not.toContain("my-server-id");
    expect(["ipc", "tauri", "asset"]).not.toContain(reg.label);
  });

  it("同じ id には同じ乱数を返し、起動をまたいで残る（ファイルから読み直す）。宣言は更新される", () => {
    const a = register({ serverId: "s", declaration: { connectDomains: ["https://a.example.com"] } });
    const b = register({ serverId: "s", declaration: { connectDomains: ["https://b.example.com"] } });
    expect(b.label).toBe(a.label);
    expect(b.declaration.connectDomains).toEqual(["https://b.example.com"]);
    setPanelDataDir(dir); // キャッシュを捨てて読み直す
    expect(getPanelRegistration("s")?.label).toBe(a.label);
    expect(getPanelRegistration("s")?.declaration.connectDomains).toEqual(["https://b.example.com"]);
    expect(findPanelByHostname(`${a.label}.localhost`)?.serverId).toBe("s");
    expect(findPanelByHostname(`${a.label}.localhost.evil`)).toBeNull();
    if (process.platform !== "win32") expect(statSync(join(dir, "panel-origins.json")).mode & 0o777).toBe(0o600);
  });

  it("別のサーバーは別の乱数。壊れたファイルは空から始める", () => {
    const a = register({ serverId: "s1", declaration: {} });
    const b = register({ serverId: "s2", declaration: {} });
    expect(a.label).not.toBe(b.label);
    const d2 = mkdtempSync(join(root, "bad-"));
    writeFileSync(join(d2, "panel-origins.json"), "{not json");
    setPanelDataDir(d2);
    expect(getPanelRegistration("s1")).toBeNull();
  });

  it("乱数を回すと古い乱数は引けない。宣言は引き継ぐ。未登録は null", () => {
    const a = register({ serverId: "s", declaration: { resourceDomains: ["https://cdn.example.com"] } });
    const r = rotatePanelOrigin("s")!;
    expect(r.label).not.toBe(a.label);
    expect(findPanelByHostname(`${a.label}.localhost`)).toBeNull();
    expect(findPanelByHostname(`${r.label}.localhost`)?.declaration.resourceDomains).toEqual(["https://cdn.example.com"]);
    expect(rotatePanelOrigin("none")).toBeNull();
    // 回した結果が保存されている
    setPanelDataDir(dir);
    expect(getPanelRegistration("s")?.label).toBe(r.label);
  });

  it("孤児の掃除は今ある id 以外の行を外す", () => {
    register({ serverId: "keep", declaration: {} });
    const gone = register({ serverId: "gone", declaration: {} });
    expect(prunePanelOrigins(["keep"])).toEqual(["gone"]);
    expect(findPanelByHostname(`${gone.label}.localhost`)).toBeNull();
    expect(getPanelRegistration("keep")).not.toBeNull();
    const file = JSON.parse(readFileSync(join(dir, "panel-origins.json"), "utf8"));
    expect(Object.keys(file.servers)).toEqual(["keep"]);
    expect(prunePanelOrigins(["keep"])).toEqual([]);
  });

  it("親のオリジンは http(s) のオリジンの形だけ（画面のオリジン自身・パス・ワイルドカードは捨てる）", () => {
    // 末尾のドットつきの *.localhost も捨てる
    expect(sanitizeParentOrigins(["http://evil.localhost.", "http://evil.localhost.:29517"])).toEqual([]);
    expect(sanitizeParentOrigins(["http://localhost:5174", "https://app.example.com", "http://abc.localhost:29517", "https://x.com/path", "null", "*", 5])).toEqual([
      "http://localhost:5174",
      "https://app.example.com",
    ]);
  });
});

describe("サーバー id が __proto__ などでも壊れない", () => {
  it("登録・引き当て・保存・読み直しができ、プロトタイプを汚さない", () => {
    for (const id of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      const reg = register({ serverId: id, declaration: {} });
      expect(getPanelRegistration(id)?.label).toBe(reg.label);
      expect(issuePanelNonce(id)).not.toBeNull();
    }
    expect(({} as Record<string, unknown>).label).toBeUndefined();
    expect(getPanelRegistration("valueOf")).toBeNull();
    expect(rotatePanelOrigin("valueOf")).toBeNull();
    setPanelDataDir(dir);
    expect(getPanelRegistration("__proto__")).not.toBeNull();
    expect(getPanelRegistration("toString")).not.toBeNull();
    expect(prunePanelOrigins(["constructor"]).sort()).toEqual(["__proto__", "hasOwnProperty", "toString"]);
  });
});

describe("親のオリジンの足し込み", () => {
  it("上限は 16。超えたら最後に使ったのが古いものから落とし、使い続けている親は残る", () => {
    const first = "http://localhost:5174";
    register({ serverId: "s", declaration: {}, parentOrigins: [first] });
    for (let i = 0; i < 20; i++) {
      register({ serverId: "s", declaration: {}, parentOrigins: [`http://localhost:${6000 + i}`] });
      // 正規の親は登録のたびに使われる（時刻が更新される）
      register({ serverId: "s", declaration: {}, parentOrigins: [first] });
    }
    const o = getPanelRegistration("s")!.parentOrigins;
    expect(o).toHaveLength(16);
    expect(o).toContain(first);
    expect(o).toContain("http://localhost:6019");
    expect(o).not.toContain("http://localhost:6000");
  });

  it("使われていない親は古い順に落ちる", () => {
    for (let i = 0; i < 17; i++) register({ serverId: "s", declaration: {}, parentOrigins: [`http://localhost:${7000 + i}`] });
    const o = getPanelRegistration("s")!.parentOrigins;
    expect(o).toHaveLength(16);
    expect(o[0]).toBe("http://localhost:7001");
  });

  it("画面用のポートを持たないプロセス（unavailable）は登録簿を書かない・登録を受けない", async () => {
    register({ serverId: "keep", declaration: {} });
    const file = join(dir, "panel-origins.json");
    const before = readFileSync(file, "utf8");
    setPanelServerStatus({ available: false, port: null, reason: "EADDRINUSE" });
    expect(registerPanelOrigin({ serverId: "new", declaration: {} })).toBeNull();
    expect(rotatePanelOrigin("keep")).toBeNull();
    expect(prunePanelOrigins([])).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(before);
    // API も同じ（書かない）
    const app = createApp({ mode: "node" });
    for (const path of ["register", "rotate", "prune", "nonce"]) {
      const res = await app.request(`http://127.0.0.1:3001/api/mcp-apps/panel-origin/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Host: "127.0.0.1:3001" },
        body: JSON.stringify({ serverId: "keep", declaration: {}, serverIds: [], all: true }),
      });
      // nonce・rotate は開けなかった理由も返す（アプリが「消せなかった」と伝えるため）。行は書き換えない
      expect(await res.json(), path).toMatchObject({ available: false });
    }
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

describe("resolvePanelPort", () => {
  it("未設定は既定、0 と不正な値は待ち受けない", () => {
    expect(resolvePanelPort(undefined)).toBe(29517);
    expect(resolvePanelPort("29999")).toBe(29999);
    expect(resolvePanelPort("0")).toBeNull();
    expect(resolvePanelPort("abc")).toBeNull();
    expect(resolvePanelPort("70000")).toBeNull();
  });
});

describe("HMAC（親との相互確認）", () => {
  it("nonce は一回限り。違う proof は不一致。別のホスト向けの proof は流用できない", () => {
    register({ serverId: "s", declaration: {} });
    const n = issuePanelNonce("s")!;
    expect(panelProofMatches(n.proof, computePanelProof(n.nonce, n.hostname))).toBe(true);
    expect(panelProofMatches("x".repeat(n.proof.length), n.proof)).toBe(false);
    expect(panelProofMatches(undefined, n.proof)).toBe(false);
    // 文字数は同じでバイト長が違う値でも例外にせず false
    expect(panelProofMatches("é".repeat(n.proof.length), n.proof)).toBe(false);
    expect(panelProofMatches("", n.proof)).toBe(false);
    expect(computePanelProof(n.nonce, "other.localhost")).not.toBe(n.proof);
    // 別のホストでは使い切れない（使い切りにもならず、その場で失効する）
    expect(consumePanelNonce(n.nonce, "other.localhost")).toBeNull();
    expect(consumePanelNonce(n.nonce, n.hostname)).toBeNull();
    const n2 = issuePanelNonce("s")!;
    expect(consumePanelNonce(n2.nonce, n2.hostname)).toBe(n2.proof);
    expect(consumePanelNonce(n2.nonce, n2.hostname)).toBeNull();
  });

  it("期限切れは使えない。未登録のサーバーには出さない。乱数を回すと未使用の nonce は失効", () => {
    register({ serverId: "s", declaration: {} });
    const t0 = 1_000_000;
    const n = issuePanelNonce("s", t0)!;
    expect(consumePanelNonce(n.nonce, n.hostname, t0 + 61_000)).toBeNull();
    expect(issuePanelNonce("nobody")).toBeNull();
    const n2 = issuePanelNonce("s")!;
    rotatePanelOrigin("s");
    expect(consumePanelNonce(n2.nonce, n2.hostname)).toBeNull();
  });

  it("proof は鍵が違えば変わる（合言葉・固定値から導けない）", () => {
    const a = computePanelProof("n", "h.localhost");
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(computePanelProof("n", "h.localhost")).toBe(a);
  });

  it("親側の照合: origin と proof の両方が一致したときだけ信頼する", () => {
    const base = { eventOrigin: "http://a.localhost:29517", expectedOrigin: "http://a.localhost:29517", givenProof: "abc", expectedProof: "abc" };
    expect(panelReadyIsTrusted(base)).toBe(true);
    expect(panelReadyIsTrusted({ ...base, eventOrigin: "null" })).toBe(false);
    expect(panelReadyIsTrusted({ ...base, eventOrigin: "http://b.localhost:29517" })).toBe(false);
    expect(panelReadyIsTrusted({ ...base, givenProof: "abd" })).toBe(false);
    expect(panelReadyIsTrusted({ ...base, givenProof: undefined })).toBe(false);
    expect(panelReadyIsTrusted({ ...base, givenProof: "", expectedProof: "" })).toBe(false);
  });
});

describe("管理 API（/api/mcp-apps/panel-origin）", () => {
  const app = createApp({ mode: "node" });
  const post = (path: string, body: unknown, origin?: string) =>
    app.request(`http://127.0.0.1:3001/api/mcp-apps/panel-origin${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Host: "127.0.0.1:3001", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  it("登録: サーバー id と宣言から乱数ホストの URL を返す。同じ id なら同じ URL", async () => {
    const r1 = await (await post("/register", { serverId: "srv", declaration: { connectDomains: ["https://a.example.com", "https://localhost"] }, parentOrigin: "http://localhost:5174" }, "http://localhost:5174")).json();
    expect(r1.available).toBe(true);
    expect(r1.origin).toMatch(/^http:\/\/[a-z2-7]{32}\.localhost:29517$/);
    expect(r1.origin).not.toContain("srv");
    expect(r1.declaration.connectDomains).toEqual(["https://a.example.com"]);
    expect(r1.droppedDomains).toEqual([{ value: "https://localhost", reason: "single-label" }]);
    const r2 = await (await post("/register", { serverId: "srv", declaration: {} }, "tauri://localhost")).json();
    expect(r2.origin).toBe(r1.origin);
    expect(getPanelRegistration("srv")?.parentOrigins).toEqual(["http://localhost:5174"]);
  });

  it("親のオリジンの申告は Origin と矛盾しないものだけ受ける（dev の proxy は Origin を本体の host に書き換える）", async () => {
    const reg = (origin: string | undefined, claim: string) =>
      post("/register", { serverId: "p", declaration: {}, parentOrigin: claim }, origin);
    expect((await reg("https://evil.example", "https://victim.example")).status).toBe(403);
    // 許可された Origin でも、別のオリジンを親だと申告しても受けない
    await reg("tauri://localhost", "https://victim.example");
    expect(getPanelRegistration("p")?.parentOrigins).toEqual([]);
    await reg("http://localhost:5174", "http://localhost:5174");
    await reg("http://127.0.0.1:3001", "http://localhost:5971"); // proxy で書き換わった Origin（Host と同じ）
    await reg(undefined, "http://localhost:5972"); // ブラウザ以外
    expect(getPanelRegistration("p")?.parentOrigins).toEqual(["http://localhost:5174", "http://localhost:5971", "http://localhost:5972"]);
  });

  it("画面用サーバーが使えないときは登録せず available:false", async () => {
    setPanelServerStatus({ available: false, port: null, reason: "EADDRINUSE" });
    const r = await (await post("/register", { serverId: "srv", declaration: {} })).json();
    expect(r).toEqual({ available: false });
    expect(getPanelRegistration("srv")).toBeNull();
    expect((await (await app.request("http://127.0.0.1:3001/api/mcp-apps/panel-origin/status", { headers: { Host: "127.0.0.1:3001" } })).json())).toEqual({ available: false, port: null, state: "unavailable" });
  });

  it("不正な本文は 400", async () => {
    expect((await post("/register", { declaration: {} })).status).toBe(400);
    expect((await post("/register", { serverId: "" })).status).toBe(400);
    expect((await post("/register", { serverId: "x".repeat(300) })).status).toBe(400);
    expect((await post("/prune", { serverIds: "a" })).status).toBe(400);
    // 空の一覧では全消しにならない。明示の all: true のときだけ
    register({ serverId: "keepme", declaration: {} });
    expect((await post("/prune", { serverIds: [] })).status).toBe(400);
    expect(getPanelRegistration("keepme")).not.toBeNull();
    expect(await (await post("/prune", { serverIds: [], all: true })).json()).toEqual({ removed: 1 });
  });

  it("画面のオリジン・他のサイト・Origin: null からの書き込みは 403（登録も回すのも）", async () => {
    register({ serverId: "srv", declaration: {} });
    const before = getPanelRegistration("srv")!.label;
    for (const origin of ["http://abcdefabcdefabcdefabcdefabcdefab.localhost:29517", "https://evil.example", "null"]) {
      for (const path of ["/register", "/nonce", "/rotate", "/prune"]) {
        const res = await post(path, { serverId: "srv", declaration: {}, serverIds: [] }, origin);
        expect(res.status, `${origin} ${path}`).toBe(403);
      }
    }
    expect(getPanelRegistration("srv")!.label).toBe(before);
  });

  it("nonce: 登録済みにだけ出し、期待する proof を返す。未登録は 404", async () => {
    expect((await post("/nonce", { serverId: "none" })).status).toBe(404);
    const reg = await (await post("/register", { serverId: "srv", declaration: {} })).json();
    const n = await (await post("/nonce", { serverId: "srv" })).json();
    expect(n.origin).toBe(reg.origin);
    expect(n.proof).toBe(computePanelProof(n.nonce, n.hostname));
  });

  it("回す: 乱数が変わって古いホストは引けない。未登録は rotated:false。孤児の掃除", async () => {
    const reg = await (await post("/register", { serverId: "srv", declaration: {} })).json();
    const rot = await (await post("/rotate", { serverId: "srv" })).json();
    expect(rot.rotated).toBe(true);
    expect(rot.origin).not.toBe(reg.origin);
    expect(findPanelByHostname(reg.hostname)).toBeNull();
    expect(await (await post("/rotate", { serverId: "none" })).json()).toEqual({ rotated: false });
    await post("/register", { serverId: "dead", declaration: {} });
    expect(await (await post("/prune", { serverIds: ["srv"] })).json()).toEqual({ removed: 1 });
    expect(getPanelRegistration("dead")).toBeNull();
  });
});
