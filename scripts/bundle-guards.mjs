// 同梱する bundle（sidecar / MCP）が、bundle のフォルダの外にあるモジュールを読まないための部品。
// bundle-server.mjs と bundle-mcp.mjs が共通で使う。
//
// 前提: 配布先の同梱物は 1 ファイル（と同梱した mcp/node_modules）で完結する。
// Node は解決できないモジュールを親フォルダへ順に探しに行くので、残った読み込みがあると
// 同梱していない場所のコードが動きうる。① 読み込み自体を無くし、② 探索範囲も閉じる。

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** `canvas` の差し替え先（読み込むと「モジュールが無い」と同じエラーになる） */
export const canvasStubPath = fileURLToPath(new URL("./canvas-stub.cjs", import.meta.url));

/** 「モジュールが無い」と同じエラーを投げる JS の式 */
function missingModuleExpression(name) {
  return `(() => { throw Object.assign(new Error("Cannot find module '${name}'"), { code: "MODULE_NOT_FOUND" }); })()`;
}

/**
 * @ai-sdk/provider-utils は自分で createRequire して `undici` を読む（esbuild の alias が効かない）。
 * undici は同梱していないので、配布版の挙動（見つからないエラー）のまま、探しに行かない形に書き換える。
 * 書き換える先が無くなった（依存の更新）場合は、check-bundle-requires が残った読み込みを見つける。
 */
export const stubRuntimeUndici = {
  name: "stub-runtime-undici",
  setup(b) {
    b.onLoad({ filter: /[\\/]@ai-sdk[\\/]provider-utils[\\/]dist[\\/]index\.m?js$/ }, (args) => ({
      contents: readFileSync(args.path, "utf8").replaceAll('nodeRequire("undici")', missingModuleExpression("undici")),
      loader: "js",
    }));
  },
};

/**
 * モジュール探索の候補を bundle のフォルダの中に限る。
 * 絞るのは探しに来た側（from）が bundle のフォルダの中にあるときだけ（ほかの場所のコードを
 * 読み込んだ場合、そのコード自身の依存の探し方は変えない）。
 * Node の内部関数が無ければ何もしない（起動は止めない）。
 *
 * banner には toString() で埋め込むので、外の変数を参照しないこと。
 */
export function installModuleSearchGuard(Module, path, bundleDir, platform) {
  const fold = (p) => (platform === "win32" ? p.toLowerCase() : p);
  const root = fold(path.resolve(bundleDir));
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  const inside = (p) => {
    if (typeof p !== "string") return false;
    const v = fold(path.resolve(p));
    return v === root || v.startsWith(rootPrefix);
  };
  const nodeModulePaths = Module._nodeModulePaths;
  if (typeof nodeModulePaths === "function") {
    Module._nodeModulePaths = function (from) {
      const found = nodeModulePaths.call(this, from);
      return inside(from) ? found.filter(inside) : found;
    };
  }
  // NODE_PATH や $HOME/.node_modules などの共通の探索先は、ここで候補に足されるので併せて絞る
  const resolveLookupPaths = Module._resolveLookupPaths;
  if (typeof resolveLookupPaths === "function") {
    Module._resolveLookupPaths = function (request, parent) {
      const found = resolveLookupPaths.call(this, request, parent);
      const from = parent && (parent.filename || parent.path);
      // 相対パスの指定はパッケージの探索ではないので、そのまま
      if (!Array.isArray(found) || !from || !inside(from) || /^\.\.?([/\\]|$)/.test(request)) return found;
      return found.filter(inside);
    };
  }
}

/**
 * installModuleSearchGuard を bundle の先頭で動かす banner。
 * createRequire は作った時点の探索先を覚えるので、createRequire より前に置くこと。
 */
export function moduleSearchGuardBanner() {
  return [
    "import __guardModule from 'node:module';",
    "import * as __guardPath from 'node:path';",
    "import { fileURLToPath as __guardFileURLToPath } from 'node:url';",
    `(${installModuleSearchGuard.toString()})(__guardModule, __guardPath, __guardPath.dirname(__guardFileURLToPath(import.meta.url)), process.platform);`,
  ].join("\n");
}

/**
 * パッケージ名での読み込みは、node_modules より先に、近い package.json が同じ名前か（自己参照）を見る。
 * bundle の横に package.json が無いと親フォルダのものが使われるので、同梱して遡りを止める。
 * ESM の import にはモジュール探索の守りが効かないため、これが受け持つ。exports は書かないこと。
 */
export function writeBundlePackageScope(bundleDir) {
  writeFileSync(join(bundleDir, "package.json"), JSON.stringify({ name: "graphium-bundled-mcp", private: true }, null, 2) + "\n");
}

/**
 * pdfjs-dist は自分で `@napi-rs/canvas` を探す。同梱する node_modules に
 * 「読み込むと見つからないエラーになる」だけのパッケージを置き、外へ探しに行かせない。
 */
export function writeCanvasStubPackage(nodeModulesDir) {
  const dir = join(nodeModulesDir, "@napi-rs", "canvas");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@napi-rs/canvas", version: "0.0.0", private: true, main: "index.js" }, null, 2) + "\n",
  );
  writeFileSync(join(dir, "index.js"), readFileSync(canvasStubPath, "utf8"));
}
