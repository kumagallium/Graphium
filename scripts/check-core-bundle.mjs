#!/usr/bin/env node
/**
 * サーバーの「中核」が Node.js にどれだけ頼っているかを測る（node だけで動く。CI からも使う）。
 *
 * scripts/core-bundle/entry.ts をブラウザ向けに束ね、そこから届くファイルについて次を一覧にする:
 *   - nodeImports:   Node.js の組み込みモジュールを直接 import している自前のファイル
 *   - nodePackages:  Node.js の組み込みモジュールを import している外のパッケージ
 *   - nodeGlobals:   process / Buffer / __dirname / require() / .unref() を使う自前のファイル
 *
 * 結果を scripts/core-bundle/baseline.json と比べる。
 *   - 一覧に無いものが増えた → 失敗（中核に Node.js への依存が新しく入った）
 *   - 一覧から減った         → 失敗（baseline を --update で更新して、減った分を確定させる）
 * 土台の口（src/server/host）に寄せた依存は数えない: host/node.ts を host/memory.ts に差し替えて束ねる。
 * 一覧を空にするのが目標。空になれば、中核は Node.js のプロセス無しで束ねられる。
 *
 * 使い方:
 *   node scripts/check-core-bundle.mjs            比べる
 *   node scripts/check-core-bundle.mjs --update   baseline を今の結果で書き直す
 */
import { readFileSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, transform } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "scripts", "core-bundle", "entry.ts");
const baselinePath = join(root, "scripts", "core-bundle", "baseline.json");
const update = process.argv.includes("--update");
const hostIndex = join(root, "src", "server", "host", "index.ts");
const hostMemory = join(root, "src", "server", "host", "memory.ts");

const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
// node:sqlite のように、接頭辞付きでしか存在しない組み込みもある
const isBuiltin = (path) => path.startsWith("node:") || builtins.has(path);

/** node_modules のパスからパッケージ名を取り出す（pnpm の .pnpm 配下にも対応） */
function packageOf(file) {
  const m = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(file);
  return m ? m[1] : null;
}

const nodeImports = new Map(); // 自前のファイル → 組み込みモジュールの集合
const nodePackages = new Map(); // パッケージ → 組み込みモジュールの集合
const add = (map, key, value) => map.set(key, (map.get(key) ?? new Set()).add(value));

const result = await build({
  entryPoints: [entry],
  bundle: true,
  platform: "browser",
  format: "esm",
  write: false,
  metafile: true,
  logLevel: "silent",
  plugins: [
    {
      name: "record-node-builtins",
      setup(b) {
        // 土台の口（src/server/host）は、Node.js の実装をメモリの実装に差し替えて束ねる。
        // Node.js が無い場所へ束ねるときと同じ差し替え（host/index.ts を参照）
        b.onResolve({ filter: /^\.\/node\.js$/ }, (args) =>
          resolve(args.importer) === hostIndex ? { path: hostMemory } : null,
        );
        b.onResolve({ filter: /.*/ }, (args) => {
          if (!isBuiltin(args.path)) return null;
          const name = args.path.replace(/^node:/, "");
          const importer = relative(root, args.importer);
          const pkg = packageOf(importer);
          if (pkg) add(nodePackages, pkg, name);
          else add(nodeImports, importer, name);
          return { path: args.path, external: true };
        });
      },
    },
  ],
}).catch((e) => {
  // 組み込みモジュール以外で束ねられない（ファイル名の変更・未知の読み込み方など）
  console.error("[core:check] 束ねに失敗しました。scripts/core-bundle/entry.ts を確かめてください。");
  for (const err of e.errors ?? []) console.error(`  ${err.location?.file ?? ""}: ${err.text}`);
  process.exit(2);
});

// 束ねが通っても実行時に落ちる書き方（import に現れない Node.js 依存）を、届いた自前のファイルから拾う
const GLOBALS = [
  ["process", /(?<![.\w$])process\s*\.(?!\s*env\.NODE_ENV\b)/],
  ["Buffer", /(?<![.\w$])Buffer\b/],
  ["__dirname", /(?<![.\w$])__(?:dir|file)name\b/],
  ["require()", /(?<![.\w$])require\s*\(/],
  [".unref()", /\.unref\s*\(/],
];
const nodeGlobals = new Map();
const ownFiles = Object.keys(result.metafile.inputs)
  .filter((f) => !f.includes("node_modules") && /\.(ts|tsx|mts|js|mjs)$/.test(f))
  .sort();
for (const f of ownFiles) {
  // コメントの中の語を拾わないよう、型とコメントを剥がしてから調べる
  const { code } = await transform(readFileSync(join(root, f), "utf8"), {
    loader: f.endsWith("x") ? "tsx" : "ts",
    legalComments: "none",
  });
  for (const [label, re] of GLOBALS) if (re.test(code)) add(nodeGlobals, f, label);
}

const toObject = (map) =>
  Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, [...v].sort()]));
const current = {
  nodeImports: toObject(nodeImports),
  nodePackages: toObject(nodePackages),
  nodeGlobals: toObject(nodeGlobals),
};
const counts = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, Object.keys(v).length]));
const summary = `届いた自前のファイル ${ownFiles.length} 本 / nodeImports ${counts.nodeImports} / nodePackages ${counts.nodePackages} / nodeGlobals ${counts.nodeGlobals}`;

if (update) {
  writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`[core:check] baseline を書き直しました: ${summary}`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
let added = 0;
let removed = 0;
for (const kind of Object.keys(current)) {
  const now = current[kind];
  const base = baseline[kind] ?? {};
  for (const key of Object.keys(now)) {
    const fresh = now[key].filter((v) => !(base[key] ?? []).includes(v));
    if (fresh.length) {
      console.error(`[core:check] NG 増えた ${kind}: ${key} → ${fresh.join(", ")}`);
      added++;
    }
  }
  for (const key of Object.keys(base)) {
    const gone = base[key].filter((v) => !(now[key] ?? []).includes(v));
    if (gone.length) {
      console.error(`[core:check] 減った ${kind}: ${key} → ${gone.join(", ")}`);
      removed++;
    }
  }
}

console.log(`[core:check] ${summary}`);
if (added) {
  console.error(
    "[core:check] 中核に Node.js への依存が新しく入りました。Node.js のプロセスが無い場所でも動かす部分なので、" +
      "土台の側（Node.js 専用のファイル）に置くか、中核に入れない判断なら scripts/core-bundle/entry.ts から外してください。",
  );
  process.exit(1);
}
if (removed) {
  console.error("[core:check] 依存が減りました。`pnpm core:check --update` で baseline を更新して、同じ PR に入れてください。");
  process.exit(1);
}
console.log("[core:check] OK（baseline と同じ）");
