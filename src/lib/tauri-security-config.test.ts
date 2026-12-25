// デスクトップ版・iPad 版の許可と CSP が緩まないことを、設定ファイルを直接読んで固定する

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../src-tauri");
const readJson = (p: string) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

describe("capabilities", () => {
  const files = readdirSync(resolve(root, "capabilities")).filter((f) => f.endsWith(".json"));
  it.each(files)("%s は画面からプログラムを起動・停止する許可（shell:）を持たない", (file) => {
    const permissions = (readJson(`capabilities/${file}`).permissions as (string | { identifier: string })[]).map((p) =>
      typeof p === "string" ? p : p.identifier,
    );
    expect(permissions.filter((p) => p.startsWith("shell:"))).toEqual([]);
  });
});

describe("CSP", () => {
  const confs = readdirSync(root)
    .filter((f) => /^tauri(\.\w+)?\.conf\.json$/.test(f))
    .map((f) => [f, readJson(f).app?.security?.csp as string | undefined] as const);
  // csp を持たない設定（iOS）は、共通の設定の csp を引き継ぐ
  const withCsp = confs.filter((c): c is readonly [string, string] => c[1] !== undefined);

  it("共通の設定は CSP を持つ", () => {
    expect(withCsp.map(([f]) => f)).toContain("tauri.conf.json");
  });
  it.each(withCsp)("%s は form-action を 'self' に絞り、script-src で inline と eval を許さない", (_f, csp) => {
    const directives = csp.split(";").map((d) => d.trim());
    expect(directives).toContain("form-action 'self'");
    const script = directives.find((d) => d.startsWith("script-src "));
    expect(script).toBeDefined();
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
  });
});
