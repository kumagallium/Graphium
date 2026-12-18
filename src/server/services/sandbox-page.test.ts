import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPythonCsp, buildPythonPage } from "./python-page";
import { buildSandboxCsp, buildSandboxPage } from "./sandbox-page";

const some = { connect: ["https://a.example.com", "wss://b.example.com"], resource: ["https://r.example.com"] };

describe("隔離ページの CSP（全文を固定する。変えるときは守りへの影響を確かめてから）", () => {
  it("不透明な枠", () => {
    expect(buildSandboxCsp({ connect: [], resource: [] }, { kind: "opaque" })).toBe(
      "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:; style-src 'unsafe-inline' blob: data:; img-src data: blob:; font-src data: blob:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; webrtc 'block'; base-uri 'none'",
    );
    // 宣言があっても、Worker と入れ子の iframe には広げない
    expect(buildSandboxCsp(some, { kind: "opaque" })).toBe(
      "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data: https://r.example.com; style-src 'unsafe-inline' blob: data: https://r.example.com; img-src data: blob: https://r.example.com; font-src data: blob: https://r.example.com; media-src data: blob: https://r.example.com; worker-src blob:; connect-src https://a.example.com wss://b.example.com; frame-src 'none'; form-action 'none'; webrtc 'block'; base-uri 'none'",
    );
  });

  it("専用オリジンの枠", () => {
    expect(buildSandboxCsp(some, { kind: "origin", ancestors: ["tauri://localhost", "https://app.example.com"] })).toBe(
      "sandbox allow-scripts allow-same-origin allow-forms; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data: https://r.example.com; style-src 'unsafe-inline' blob: data: https://r.example.com; img-src data: blob: https://r.example.com; font-src data: blob: https://r.example.com; media-src data: blob: https://r.example.com; worker-src blob: https://r.example.com; connect-src https://a.example.com wss://b.example.com; frame-src https://r.example.com; form-action 'none'; webrtc 'block'; base-uri 'none'; frame-ancestors tauri://localhost https://app.example.com",
    );
  });

  it("Python の枠", () => {
    const rt = "http://127.0.0.1:3001/python-runtime/1/";
    expect(buildPythonCsp({ rt, nonce: "N", ancestors: ["tauri://localhost"] })).toBe(
      `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-eval' 'wasm-unsafe-eval' blob: ${rt} 'nonce-N'; connect-src ${rt}; worker-src blob:; img-src data: blob:; style-src 'unsafe-inline'; frame-src 'none'; form-action 'none'; webrtc 'block'; base-uri 'none'; frame-ancestors tauri://localhost`,
    );
  });
});

// iPad の口（src-tauri/src/sandbox_host.rs）に埋め込む型。正本はこの関数で、Rust はファイルを読み込んで差し込み口だけを埋める。
// 関数を変えたら `pnpm vitest run sandbox-page -u` で書き出し直す（CI では書き出さず、ずれていれば落ちる）
describe("iPad 向けに書き出した型", () => {
  const opaque = { kind: "opaque", ancestors: ["tauri://localhost"] } as const;
  const out = (name: string) => `../../../src-tauri/sandbox/${name}`;

  it("ページ", async () => {
    await expect(buildSandboxPage("__GRAPHIUM_PROOF__")).toMatchFileSnapshot(out("panel.html"));
  });

  it("CSP", async () => {
    const csp = buildSandboxCsp({ connect: ["__GRAPHIUM_CONNECT__"], resource: ["__GRAPHIUM_RESOURCE__"] }, opaque);
    await expect(csp).toMatchFileSnapshot(out("panel.csp.txt"));
  });

  it("Python のページと CSP", async () => {
    const slots = { rt: "__GRAPHIUM_RT__", nonce: "__GRAPHIUM_NONCE__" };
    await expect(buildPythonPage({ ...slots, proof: "__GRAPHIUM_PROOF__" })).toMatchFileSnapshot(out("python.html"));
    await expect(buildPythonCsp({ ...slots, ancestors: opaque.ancestors })).toMatchFileSnapshot(out("python.csp.txt"));
  });

  it("差し込んだあとの見本（Rust のテストが同じ結果になるかを見る）", async () => {
    const cases = [
      { connect: [], resource: [] },
      some,
      { connect: [], resource: ["https://r1.example.com", "https://*.r2.example.com:8443"] },
      { connect: ["https://a.example.com"], resource: [] },
    ].map((d) => ({ ...d, csp: buildSandboxCsp(d, opaque) }));
    await expect(`${JSON.stringify(cases, null, 2)}\n`).toMatchFileSnapshot(out("panel.cases.json"));
  });
});

describe("隔離ページ", () => {
  it("proof は渡したときだけ ready に付く", () => {
    expect(buildSandboxPage()).not.toContain("proof:");
    expect(buildSandboxPage("P")).toContain('token: token, proof: "P" }');
    expect(buildPythonPage({ rt: "r", nonce: "N" })).not.toContain("proof:");
    expect(buildPythonPage({ rt: "r", nonce: "N", proof: "P" })).toContain('token: token, proof: "P" }');
  });

  it("Python のページは nonce と実行環境の URL を差し込み、< を文字列の中でエスケープする", () => {
    const page = buildPythonPage({ rt: "http://127.0.0.1:1/</script>/", nonce: "N" });
    expect(page).toContain('<script nonce="N">');
    expect(page).toContain('var RT = "http://127.0.0.1:1/\\u003c/script>/"');
    expect(page.match(/<\/script>/g)).toHaveLength(1);
  });

  it("正本のファイルは Node.js にも Hono にも頼らない", () => {
    for (const f of ["sandbox-page.ts", "python-page.ts"]) {
      expect(readFileSync(new URL(`./${f}`, import.meta.url), "utf8")).not.toMatch(/^import .*from "|require\(/m);
    }
  });
});
