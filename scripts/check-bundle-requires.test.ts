// @vitest-environment node
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error 型宣言の無い .mjs
import { checkBundleRequires, findDisallowedLoads } from "./check-bundle-requires.mjs";

const specs = (code: string, allow: string[] = []) =>
  (findDisallowedLoads(code, allow) as { spec: string }[]).map((f) => f.spec);

const banner = "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);\n";
// minify した esbuild が ESM 出力に入れる require の代わり
const shim =
  'var ee=(e=>typeof require<"u"?require:typeof Proxy<"u"?new Proxy(e,{get:(t,r)=>(typeof require<"u"?require:t)[r]}):e)' +
  '(function(e){if(typeof require<"u")return require.apply(this,arguments);throw Error("x")});\n';

describe("check-bundle-requires", () => {
  it("組み込み以外の読み込みが残っていれば見つける", () => {
    expect(specs('import x from "left-pad";')).toEqual(["left-pad"]);
    expect(specs('export * from "./near.js";')).toEqual(["./near.js"]);
    expect(specs('const m = await import("pkg/sub");')).toEqual(["pkg/sub"]);
    expect(specs(banner + 'try { require("canvas") } catch {}')).toEqual(["canvas"]);
    expect(specs(banner + shim + 'function f(){try{ee("canvas")}catch{}}')).toEqual(["canvas"]);
    expect(specs(banner + 'require.resolve("pkg/package.json");')).toEqual(["pkg/package.json"]);
    expect(specs('import.meta.resolve("pkg");')).toEqual(["pkg"]);
    // 依存が自分で createRequire した関数（別名の import・非同期に取った module の両方）
    expect(specs('import{createRequire as c}from"node:module";var q=c(import.meta.url);q("koffi-x");')).toEqual([
      "koffi-x",
    ]);
    expect(specs('async function f(){let t=await load("node:module"),r=t.createRequire(at());r("undici")}')).toEqual([
      "undici",
    ]);
  });

  it("組み込み・許した名前・読み込みでないものは通す", () => {
    expect(specs(banner + 'import fs from "node:fs"; require("path"); require("fs/promises"); await import("node:os");')).toEqual(
      [],
    );
    expect(specs('await import("pdfjs-dist/legacy/build/pdf.mjs");', ["pdfjs-dist"])).toEqual([]);
    expect(specs('await import("pdfjs-dist-other");', ["pdfjs-dist"])).toEqual(["pdfjs-dist-other"]);
    // 生成コードの文字列や、同じ短い名前の別の関数は数えない
    expect(specs(banner + shim + 'const s = "require(\\"ajv\\")"; function g(ee){ee("string")} ')).toEqual([]);
    expect(specs('import{createRequire as c}from"node:module";var r=c(import.meta.url);function h(r){r("number")}')).toEqual([]);
  });

  const dir = mkdtempSync(join(tmpdir(), "bundle-check-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("ファイルに残っていれば例外、無ければ通る", () => {
    const bad = join(dir, "bad.mjs");
    const ok = join(dir, "ok.mjs");
    writeFileSync(bad, 'import x from "left-pad";');
    writeFileSync(ok, 'import fs from "node:fs";');
    expect(() => checkBundleRequires(bad)).toThrow(/left-pad/);
    expect(() => checkBundleRequires(ok)).not.toThrow();
  });
});
