// core-probe のページを 1 本に束ねる（土台の口は Tauri 用に差し替える）。出力先は引数で受ける
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
await build({
  entryPoints: [resolve(root, "scripts/core-probe/page.ts")],
  bundle: true, platform: "browser", format: "iife", outfile: process.argv[2], logLevel: "warning",
  define: { "import.meta.env.DEV": "false", __GRAPHIUM_IN_PROCESS_CORE__: "true", __CORE_PROBE_LIVE__: String(process.env.CORE_PROBE_LIVE === "1") },
  plugins: [{ name: "host", setup(b) {
    b.onResolve({ filter: /^\.\/node\.js$/ }, (a) =>
      a.importer === resolve(root, "src/server/host/index.ts") ? { path: resolve(root, "src/in-process/host-tauri.ts") } : null);
  } }],
});
