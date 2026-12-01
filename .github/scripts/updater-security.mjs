#!/usr/bin/env node
// src-tauri/updater-security.json から latest.json の `security` 配列を作る。
//
// 使い方: node .github/scripts/updater-security.mjs <リリースの版 x.y.z> [ファイルのパス]
//   標準出力に [{fixedIn, platforms?}] の JSON を 1 行で出す（note は出さない）。
//   どんな失敗でも [] を出して exit 0（理由は標準エラーへ）。リリースを止めないため。
//
// 検査の中身は src/lib/update-security.ts の parseSecurityEntries と揃える
// （依存なしの素の Node で書く。src/ は import しない）。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const STRICT_VERSION = /^\d+\.\d+\.\d+$/;
const KNOWN_TARGETS = ["darwin-aarch64", "windows-x86_64"];
const MAX_ENTRIES = 200;

function cmp(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** ファイルの中身とリリースの版から security 配列を作る。壊れた入力は [] */
export function buildSecurityField(fileText, releaseVersion) {
  try {
    if (typeof releaseVersion !== "string" || !STRICT_VERSION.test(releaseVersion)) {
      process.stderr.write(`updater-security: release version is not x.y.z: ${releaseVersion}\n`);
      return [];
    }
    const entries = JSON.parse(fileText)?.entries;
    if (!Array.isArray(entries)) return [];
    const out = [];
    for (const item of entries.slice(0, MAX_ENTRIES)) {
      if (typeof item !== "object" || item === null) continue;
      const { fixedIn, platforms } = item;
      if (typeof fixedIn !== "string" || !STRICT_VERSION.test(fixedIn)) continue;
      // リリースの版より新しい修正は、この latest.json には載せない
      if (cmp(fixedIn, releaseVersion) > 0) continue;
      if (platforms === undefined) {
        out.push({ fixedIn });
        continue;
      }
      if (!Array.isArray(platforms)) continue;
      const known = platforms.filter(
        (p) => typeof p === "string" && KNOWN_TARGETS.includes(p),
      );
      if (known.length === 0) continue;
      out.push({ fixedIn, platforms: known });
    }
    return out;
  } catch (e) {
    process.stderr.write(`updater-security: ${e instanceof Error ? e.message : e}\n`);
    return [];
  }
}

// 直接実行のときだけ CLI として動く
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let result = [];
  try {
    const version = process.argv[2] ?? "";
    const path = process.argv[3] ?? "src-tauri/updater-security.json";
    result = buildSecurityField(readFileSync(path, "utf8"), version);
  } catch (e) {
    process.stderr.write(`updater-security: ${e instanceof Error ? e.message : e}\n`);
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
