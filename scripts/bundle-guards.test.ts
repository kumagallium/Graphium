// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import {
  canvasStubPath,
  moduleSearchGuardBanner,
  writeBundlePackageScope,
  writeCanvasStubPackage,
  // @ts-expect-error 型宣言の無い .mjs
} from "./bundle-guards.mjs";
// @ts-expect-error 型宣言の無い .mjs
import { findDisallowedLoads } from "./check-bundle-requires.mjs";

let root: string;
let app: string;

function pkg(nodeModules: string, name: string, body: string) {
  const dir = join(nodeModules, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, main: "index.js" }));
  writeFileSync(join(dir, "index.js"), body);
}

/** banner を付けたスクリプトを app フォルダで動かし、標準出力を返す */
function runInApp(body: string, env: Record<string, string> = {}): string {
  const file = join(app, "bundle.mjs");
  writeFileSync(
    file,
    [
      moduleSearchGuardBanner(),
      "import { createRequire } from 'node:module';",
      "const require = createRequire(import.meta.url);",
      "const load = (r, n) => { try { return r(n) } catch (e) { return e.code } };",
      body,
    ].join("\n"),
  );
  return execFileSync(process.execPath, [file], { encoding: "utf8", env: { ...process.env, ...env } }).trim();
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "bundle-guard-")));
  app = join(root, "a", "b", "app");
  mkdirSync(app, { recursive: true });
  pkg(join(root, "node_modules"), "planted", "module.exports = 'outside'");
  pkg(join(root, "node_path"), "from-node-path", "module.exports = 'outside'");
  pkg(join(app, "node_modules"), "shipped", "module.exports = 'inside'");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("モジュール探索の守り", () => {
  it("bundle のフォルダの外（親フォルダ・NODE_PATH）へは探しに行かない", () => {
    const out = runInApp(
      "console.log([load(require, 'planted'), load(createRequire(import.meta.url), 'planted'), load(require, 'from-node-path')].join(','));",
      { NODE_PATH: join(root, "node_path") },
    );
    expect(out).toBe("MODULE_NOT_FOUND,MODULE_NOT_FOUND,MODULE_NOT_FOUND");
  });

  it("同梱したものと組み込みは今までどおり読める", () => {
    expect(runInApp("console.log(load(require, 'shipped'), typeof load(require, 'node:fs').readFileSync, typeof load(require, 'path').join);")).toBe(
      "inside function function",
    );
  });

  it("bundle の外にあるコードが自分の依存を探すのは変えない", () => {
    const plugin = join(root, "plugins", "p");
    mkdirSync(plugin, { recursive: true });
    writeFileSync(join(plugin, "main.js"), "module.exports = require('planted')");
    expect(runInApp(`console.log(load(require, ${JSON.stringify(join(plugin, "main.js"))}));`)).toBe("outside");
  });
});

describe("bundle の横の package.json", () => {
  it("親フォルダの package.json が名乗っても、同梱のパッケージを読む", () => {
    // 同梱するパッケージと同じ名前を名乗る package.json を親フォルダに置く
    writeFileSync(join(root, "a", "package.json"), JSON.stringify({ name: "shipped", exports: { ".": "./other.js" } }));
    writeFileSync(join(root, "a", "other.js"), "module.exports = 'outside'");
    writeBundlePackageScope(app);
    try {
      expect(runInApp("console.log((await import('shipped')).default, load(require, 'shipped'));")).toBe("inside inside");
    } finally {
      rmSync(join(root, "a", "package.json"));
      rmSync(join(app, "package.json"));
    }
  });
});

describe("canvas のスタブ", () => {
  it("同梱の @napi-rs/canvas は、読み込むと「モジュールが無い」になる", () => {
    writeCanvasStubPackage(join(app, "node_modules"));
    expect(runInApp("console.log(load(require, '@napi-rs/canvas'));")).toBe("MODULE_NOT_FOUND");
  });

  it("bundle に差し替えると try の代替に落ち、読み込みは残らない", async () => {
    const entry = join(root, "entry.cjs");
    writeFileSync(entry, "let v; try { v = require('canvas') } catch (e) { v = e.code } console.log(v);");
    const outfile = join(app, "canvas-out.mjs");
    await build({
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      format: "esm",
      minify: true,
      outfile,
      alias: { canvas: canvasStubPath },
      logLevel: "silent",
    });
    expect(findDisallowedLoads(readFileSync(outfile, "utf8"))).toEqual([]);
    expect(execFileSync(process.execPath, [outfile], { encoding: "utf8" }).trim()).toBe("MODULE_NOT_FOUND");
  });
});
