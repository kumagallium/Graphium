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
 * そのあと、束ねたものを Node.js のグローバル（process・Buffer・require など）が無い箱で読み込み、
 * 口をいくつか呼ぶ（読み込んだ瞬間に落ちる書き方・呼んだときに Node.js を踏む書き方を拾う）。
 *
 * 使い方:
 *   node scripts/check-core-bundle.mjs            比べる
 *   node scripts/check-core-bundle.mjs --update   baseline を今の結果で書き直す
 */
import { readFileSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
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

const recordNodeBuiltins = {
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
};
const onBundleError = (e) => {
  // 組み込みモジュール以外で束ねられない（ファイル名の変更・未知の読み込み方など）
  console.error("[core:check] 束ねに失敗しました。scripts/core-bundle/entry.ts を確かめてください。");
  for (const err of e.errors ?? []) console.error(`  ${err.location?.file ?? ""}: ${err.text}`);
  process.exit(2);
};

const result = await build({
  entryPoints: [entry],
  bundle: true,
  platform: "browser",
  format: "esm",
  write: false,
  metafile: true,
  logLevel: "silent",
  plugins: [recordNodeBuiltins],
}).catch(onBundleError);

// 束ねが通っても実行時に落ちる書き方（import に現れない Node.js 依存）を、届いた自前のファイルから拾う
const GLOBALS = [
  ["process", /(?<![.\w$])process\s*\.(?!\s*env\.NODE_ENV\b)/],
  ["Buffer", /(?<![.\w$])Buffer\b/],
  ["__dirname", /(?<![.\w$])__(?:dir|file)name\b/],
  ["require()", /(?<![.\w$])require\s*\(/],
  [".unref()", /\.unref\s*\(/],
];
// 文字列の中の語を拾ってしまうファイル（コードとしては Node.js のグローバルを使っていない）。
// 除くのは「その語がちょうどこの回数だけ出る」ときに限る。本物の使用が足されて回数が増えたら数える
const TEXT_ONLY_HITS = {
  // 「上書きされると困る名前」の一覧に "Buffer" という文字列が 1 つある
  "src/lib/clobber-id.ts": { Buffer: 1 },
  // AI への指示文が "…into its process." で終わる箇所が 1 つある
  "src/server/services/prov-ingester.ts": { process: 1 },
};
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
  for (const [label, re] of GLOBALS) {
    const hits = code.match(new RegExp(re.source, "g"))?.length ?? 0;
    if (hits > 0 && hits !== (TEXT_ONLY_HITS[f]?.[label] ?? 0)) add(nodeGlobals, f, label);
  }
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

// ---- 束ねたものを、Node.js のグローバルが無い箱で読み込んで呼ぶ ----
// ブラウザにもあるものだけを渡す。process・Buffer・require・__dirname・global は渡さない
const WEB_GLOBALS = [
  "fetch", "Request", "Response", "Headers", "URL", "URLSearchParams", "TextEncoder", "TextDecoder",
  "TextEncoderStream", "TextDecoderStream", "AbortController", "AbortSignal", "setTimeout", "clearTimeout",
  "setInterval", "clearInterval", "queueMicrotask", "structuredClone", "crypto", "console", "atob", "btoa",
  "ReadableStream", "WritableStream", "TransformStream", "CompressionStream", "DecompressionStream",
  "Blob", "File", "FormData", "performance", "Event", "EventTarget", "CustomEvent", "DOMException",
  "MessageChannel", "BroadcastChannel", "WebSocket", "navigator",
];
const loadFailures = [];
try {
  const loadable = await build({
    stdin: {
      contents: `import { createCoreApp } from "./scripts/core-bundle/entry.ts"; globalThis.__graphiumCore = createCoreApp();`,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    platform: "browser",
    format: "iife",
    write: false,
    logLevel: "silent",
    plugins: [recordNodeBuiltins],
  }).catch(onBundleError);
  const box = {};
  for (const name of WEB_GLOBALS) if (name in globalThis) box[name] = globalThis[name];
  box.globalThis = box;
  box.self = box;
  box.window = box;
  vm.createContext(box);
  // ここで落ちるのは、読み込んだ瞬間に Node.js のグローバルを踏む書き方（最上位の process.env など）
  vm.runInContext(loadable.outputFiles[0].text, box, { filename: "graphium-core.js" });
  const app = box.__graphiumCore;
  const json = { "content-type": "application/json" };
  // 外へは出ない口だけを呼ぶ（設定はメモリの上の空の置き場）
  const calls = [
    ["GET /api/health", new Request("http://core.local/api/health"), 200, (b) => b.status === "healthy" && b.pid === 0],
    ["GET /api/models", new Request("http://core.local/api/models"), 200, (b) => Array.isArray(b.models) && b.models.length === 0],
    ["GET /api/profiles", new Request("http://core.local/api/profiles"), 200, () => true],
    [
      "POST /api/mcp/test（stdio はこの端末では使えない）",
      new Request("http://core.local/api/mcp/test", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ server: { type: "stdio", name: "x", command: "npx" } }),
      }),
      200,
      (b) => b.ok === false && /not available on this device/.test(b.error),
    ],
    [
      "POST /api/models/available（Copilot はこの端末では使えない）",
      new Request("http://core.local/api/models/available", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ provider: "copilot-subscription" }),
      }),
      502,
      (b) => /GitHub Copilot is not available on this device/.test(b.error ?? ""),
    ],
    [
      "POST /api/url/reader（名前を引けない端末では、ホスト名の宛先を止める）",
      new Request("http://core.local/api/url/reader", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ url: "http://core-check.invalid/" }),
      }),
      403,
      (b) => /not allowed/i.test(b.error ?? ""),
    ],
  ];
  for (const [label, request, status, okBody] of calls) {
    try {
      const res = await app.fetch(request);
      const text = await res.text();
      let body = {};
      try {
        body = JSON.parse(text);
      } catch {
        // JSON でない本文は、形の確認で落ちる
      }
      if (res.status !== status || !okBody(body)) {
        loadFailures.push(`${label}: ${res.status} ${text.slice(0, 200)}`);
      }
    } catch (e) {
      loadFailures.push(`${label}: ${e?.stack?.split("\n").slice(0, 3).join(" / ") ?? e}`);
    }
  }
  if (!loadFailures.length) console.log(`[core:check] OK（Node.js のグローバルが無い箱で読み込めて、口 ${calls.length} 本が期待どおり）`);
} catch (e) {
  loadFailures.push(`読み込みで落ちました: ${e?.stack?.split("\n").slice(0, 4).join(" / ") ?? e}`);
}
if (loadFailures.length) {
  console.error("[core:check] NG 束ねた中核が、Node.js のグローバルが無い箱で期待どおりに動きません:");
  for (const f of loadFailures) console.error(`  ${f}`);
  process.exit(1);
}
