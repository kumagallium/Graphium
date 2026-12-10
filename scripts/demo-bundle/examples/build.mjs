/**
 * 見本集の束（public/demo/examples-ja.json / examples-en.json）を作る。
 *
 *   node scripts/demo-bundle/examples/build.mjs
 *
 * 1. 合成画像（SEM・EDS）を Playwright の headless Chromium で描く（synth-images.mjs）。
 *    PNG は scripts/demo-bundle/examples/out/ に出す（目で見る用）。ノートには JPEG を埋め込む
 * 2. 計算ブロックの結果を、アプリの計算エンジンで評価する（calc-eval.ts を tsx で呼ぶ）
 * 3. 7 本のノート（content.mjs）を ja / en の束にして書き出す
 *
 * ノートの id は notes.json の固定値。再実行しても、画像・ブロック id・本文は同じになる
 * （束の createdAt だけは固定の日時にしてある）。
 */
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { renderImages } from "./synth-images.mjs";
import { buildNotes, calcInputs } from "./content.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const outDir = resolve(here, "out");
const demoDir = resolve(root, "public/demo");
const spec = JSON.parse(readFileSync(resolve(here, "notes.json"), "utf8"));

mkdirSync(outDir, { recursive: true });
mkdirSync(demoDir, { recursive: true });

// 1. 画像
const img = await renderImages();
writeFileSync(resolve(outDir, "sem.png"), img.sem.png);
writeFileSync(resolve(outDir, "eds.png"), img.eds.png);
const images = {
  sem: `data:image/jpeg;base64,${img.sem.jpeg.toString("base64")}`,
  eds: `data:image/jpeg;base64,${img.eds.jpeg.toString("base64")}`,
};

// 2. 計算の結果（言語ごと）
function evalCalc(lang) {
  const input = calcInputs(lang);
  const out = execFileSync(resolve(root, "node_modules/.bin/tsx"), [resolve(here, "calc-eval.ts")], {
    input: JSON.stringify(input),
    cwd: root,
    encoding: "utf8",
  });
  const r = JSON.parse(out);
  const bad = r.lines.filter((l) => l.kind === "error");
  if (bad.length > 0) throw new Error(`calc error (${lang}): ${JSON.stringify(bad)}`);
  return { source: input.source, lines: r.lines, mass: r.exports.mass };
}

// 3. 束
for (const lang of ["ja", "en"]) {
  const docs = buildNotes(lang, { images, calc: evalCalc(lang) });
  const notes = spec.notes.map((n) => {
    const doc = docs[n.key];
    if (!doc) throw new Error(`note not built: ${n.key}`);
    return { id: n.id, doc };
  });
  const bundle = {
    format: "graphium-demo-bundle",
    version: 1,
    id: `examples-${lang}`,
    language: lang,
    createdAt: "2026-04-20T00:00:00.000Z",
    notes,
    wiki: [],
  };
  const path = resolve(demoDir, `examples-${lang}.json`);
  const json = JSON.stringify(bundle);
  writeFileSync(path, json);
  console.log(`[examples] ${path} notes=${notes.length} size=${(Buffer.byteLength(json) / 1024).toFixed(0)} KB`);
}
