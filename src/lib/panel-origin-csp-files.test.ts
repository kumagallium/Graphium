// MCP Apps の画面の専用オリジンを、デスクトップ版の CSP と macOS の ATS が通すか（設定ファイルを直接読む）

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL_PORT } from "./panel-port";

const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const frameSrcOf = (file: string): string[] => {
  const csp = (JSON.parse(read(file)) as { app: { security: { csp: string } } }).app.security.csp;
  return csp.split(";").map((s) => s.trim()).find((d) => d.startsWith("frame-src "))!.split(/\s+/).slice(1);
};

describe("デスクトップ版の CSP（frame-src）", () => {
  const origin = `http://*.localhost:${DEFAULT_PANEL_PORT}`;
  it("既定のポートは画面用サーバーと同じ 29517（番号を変えたら、tauri の 2 つの CSP と Info.plist も直す）", () => {
    expect(DEFAULT_PANEL_PORT).toBe(29517);
  });
  it("macOS の CSP は専用オリジンを frame-src に持つ。Windows は使わないので持たない（段 4 で足す）", () => {
    expect(frameSrcOf("src-tauri/tauri.macos.conf.json")).toContain(origin);
    expect(frameSrcOf("src-tauri/tauri.windows.conf.json")).not.toContain(origin);
  });
  it("今ある枠（不透明な隔離ページ・Python の枠）は残す", () => {
    for (const f of ["src-tauri/tauri.macos.conf.json", "src-tauri/tauri.windows.conf.json"]) {
      expect(frameSrcOf(f)).toContain("http://127.0.0.1:3001/mcp-app-sandbox");
      expect(frameSrcOf(f)).toContain("http://127.0.0.1:3001/python-sandbox");
    }
  });
  it("パネルを出さない環境の既定 CSP は frame-src 'none' のまま", () => {
    expect(frameSrcOf("src-tauri/tauri.conf.json")).toEqual(["'none'"]);
  });
  it("専用オリジンは frame-src だけ。ほかの指令（connect-src・script-src など）には入れない", () => {
    for (const f of ["src-tauri/tauri.macos.conf.json", "src-tauri/tauri.windows.conf.json"]) {
      const csp = (JSON.parse(read(f)) as { app: { security: { csp: string } } }).app.security.csp;
      const others = csp.split(";").map((s) => s.trim()).filter((d) => !d.startsWith("frame-src "));
      expect(others.join(";")).not.toContain(".localhost:" + DEFAULT_PANEL_PORT);
    }
  });
});

describe("macOS の ATS（Info.plist）", () => {
  const plist = read("src-tauri/Info.plist");
  it("localhost（とそのサブドメイン）だけ平文 HTTP を許す例外ドメインを持つ", () => {
    const m = /<key>NSAppTransportSecurity<\/key>\s*<dict>([\s\S]*?)<\/dict>\s*<\/dict>\s*<\/dict>/.exec(plist);
    expect(m).toBeTruthy();
    expect(plist).toMatch(/<key>NSExceptionDomains<\/key>\s*<dict>\s*<key>localhost<\/key>/);
    expect(plist).toMatch(/<key>NSIncludesSubdomains<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>NSExceptionAllowsInsecureHTTPLoads<\/key>\s*<true\/>/);
  });
  it("広すぎる指定（全体の許可・Web コンテンツの許可）は入れない", () => {
    expect(plist).not.toMatch(/<key>NSAllowsArbitraryLoads<\/key>/);
    expect(plist).not.toMatch(/<key>NSAllowsArbitraryLoadsInWebContent<\/key>\s*<true\/>/);
    expect(plist).not.toMatch(/<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
    // 例外ドメインは localhost だけ
    expect((plist.match(/<key>NSExceptionDomains<\/key>/g) ?? []).length).toBe(1);
  });
});
