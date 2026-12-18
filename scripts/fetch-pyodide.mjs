// iPad のアプリに同梱する Python（Pyodide の中核と、決まったパッケージ＋依存）を src-tauri/pyodide/ に置く。
//
// 版の正本は src/server/services/pyodide-version.ts、中核のハッシュは python-runtime.ts。パッケージは、照合済みの lock にある sha256 で確かめる。
// 既に置いてあるものも毎回照合し、合わなければ取り直す。一覧に無いファイルは消す（同梱物に混ざらないように）。

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** 同梱するパッケージ（依存は lock から足す） */
const PACKAGES = ["numpy", "matplotlib", "pandas", "scipy"];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src-tauri", "pyodide");
const source = readFileSync(join(root, "src/server/services/python-runtime.ts"), "utf8");
const version = readFileSync(join(root, "src/server/services/pyodide-version.ts"), "utf8").match(/PYODIDE_VERSION = "([^"]+)"/)?.[1];
const core = Object.fromEntries([...source.matchAll(/^ {2}"([^"]+)": "([0-9a-f]{64})",$/gm)].map((m) => [m[1], m[2]]));
const CORE = ["pyodide.js", "pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
if (!version || CORE.some((name) => !core[name])) throw new Error("版とハッシュを読めません");

mkdirSync(out, { recursive: true });

async function place(name, sha256) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(name)) throw new Error(`使えない名前: ${name}`);
  const dest = join(out, name);
  const matches = (data) => createHash("sha256").update(data).digest("hex") === sha256;
  try {
    const have = readFileSync(dest);
    if (matches(have)) return have.length;
  } catch {
    // まだ無い
  }
  const res = await fetch(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${name}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (!matches(data)) throw new Error(`${name}: ハッシュが合いません`);
  writeFileSync(`${dest}.part`, data);
  renameSync(`${dest}.part`, dest);
  return data.length;
}

let total = 0;
for (const [name, sha] of Object.entries(core)) total += await place(name, sha);

const lock = JSON.parse(readFileSync(join(out, "pyodide-lock.json"), "utf8")).packages;
const wanted = new Set();
const add = (name) => {
  if (wanted.has(name)) return;
  if (!lock[name]) throw new Error(`lock に無いパッケージ: ${name}`);
  wanted.add(name);
  lock[name].depends.forEach(add);
};
PACKAGES.forEach(add);
for (const name of wanted) total += await place(lock[name].file_name, lock[name].sha256);

const keep = new Set([...Object.keys(core), ...[...wanted].map((n) => lock[n].file_name)]);
for (const name of readdirSync(out)) if (!keep.has(name)) rmSync(join(out, name), { recursive: true });
console.log(`Pyodide ${version}: ${keep.size} ファイル・${(total / 1024 / 1024).toFixed(1)} MB（${[...wanted].join(", ")}）`);
