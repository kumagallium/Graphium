/**
 * マニュアル用スクリーンショット撮影（紙の書き込みを入れる・日本語 UI）
 *
 * 対象:
 *   paper-notes-review        手書きの写真を読んだ一覧（訂正の行を選び、写真の拡大を出した状態）
 *   paper-notes-result        写真 2 枚を入れて保存したあとのノート
 *   paper-notes-cells-review  表のセルを入れる一覧（入れるセルのある行を選んだ状態）
 *   paper-notes-cells-result  写真 2 枚を入れて保存したあとのノート（表の空欄に値が入る）
 *   paper-notes-page-review   白紙のノートで手書きのページの写真を選んだあとの、書き起こしを確かめる画面（英語 UI）
 *
 * AI は呼ばない。POST /api/paper-notes/read を横取りして、写真ごとに記録しておいた読み取り結果
 * （アプリの API が返した entries。行の位置 after・セル cell 付き）をそのまま返す。
 * ノートへの入れ方・一覧の表示・保存は、すべて本物のアプリが行う。
 *
 * 素材フォルダ（--assets）に置くもの:
 *   <写真>.jpg と read-<写真の名前>.json（例: IMG_1391-upright.jpg と read-IMG_1391-upright.json）
 *   - 手書き: IMG_1391-upright.jpg / IMG_1392-upright.jpg（ノート paper-a）
 *   - セル:   sheet-B-1.jpg / sheet-B-2.jpg（ノート paper-b）
 *   - ページ: notebook-page.jpg と transcribe-notebook-page.md（白紙のノート paper-page。
 *             POST /api/paper-notes/transcribe を横取りして、この Markdown を返す）。
 *             locate-notebook-page.json は POST /api/paper-notes/locate の返事の記録（{ lineBoxes }）
 * ノート paper-a（食パンの試作計画）・paper-b（食パンの試作計画 2 回目）は、隔離 DATA_DIR の notes/ に
 * 先に置いておく。素材とノートは公開リポジトリには入れない（測定の記録のほうにある）。
 *
 * 使い方（API とフロントは別々に起動し、PORT は両方に渡す）:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts
 *   PORT=<api> node_modules/.bin/vite preview --port <port> --strictPort --host 127.0.0.1
 *   node scripts/manual-screenshots-paper-notes.mjs --port <port> --assets <dir>
 *   node scripts/manual-screenshots-paper-notes.mjs --port <port> --assets <dir> --only cells
 *
 * オプション:
 *   --port <port>    アプリのポート（既定 5981）
 *   --assets <dir>   写真と読み取りの記録の置き場（必須）
 *   --only <name>    handwriting（手書きの 2 枚）・cells（セルの 2 枚）・page（手書きのページの 1 枚）
 *   --out <dir>      出力先（既定 manual/public/screenshots）
 *
 * 罠:
 * - ウェルカムモーダル（Graphium を開始）は出るのを待ってから閉じる
 * - Service Worker を block しないと PWA の自動リロードが操作と競合する
 * - 写真は hidden の input[type=file] に setInputFiles で入れる
 * - 一度入れたノートは書き換わるので、撮り直すときはノートを置き直してから流す
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const port = parseInt(opt("--port", "5981"), 10);
const assets = opt("--assets", null);
const only = opt("--only", null);
const OUT = resolve(opt("--out", resolve(__dirname, "../manual/public/screenshots")));
if (!assets) {
  console.error("--assets <dir> が要ります");
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });

const BASE = `http://127.0.0.1:${port}/Graphium/app/`;
// 旧図と同じ大きさ（1440×900 @2x = 2880×1800）
const VIEWPORT = { width: 1440, height: 900 };
// AI が使える状態に見せるための表示専用のモデル（呼ばれない）
const MODELS = [
  { id: "m1", name: "Claude Opus", provider: "anthropic", modelId: "claude-opus-5-5", apiKey: "dummy", apiBase: null },
];

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  locale: "ja-JP",
  serviceWorkers: "block",
});
await ctx.addInitScript((models) => {
  localStorage.setItem("graphium_locale", "ja");
  localStorage.setItem("graphium-llm-models", JSON.stringify(models));
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
}, MODELS);

// いま読ませている写真の名前。横取りした要求に、その写真の記録を返す
let currentPhoto = null;
await ctx.route("**/api/paper-notes/read", async (route) => {
  const file = join(assets, `read-${currentPhoto}.json`);
  if (!currentPhoto || !existsSync(file)) {
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: `no record: ${file}` }) });
    return;
  }
  const entries = JSON.parse(readFileSync(file, "utf8"));
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ entries, model: "claude-opus-5-5" }),
  });
});

const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("  pageerror", String(e).slice(0, 200)));

let welcomed = false;
async function openNote(id, title) {
  await page.goto(`${BASE}#note/${id}`, { waitUntil: "domcontentloaded" });
  if (!welcomed) {
    const start = page.getByRole("button", { name: /Open Graphium|Graphium を開始/ });
    await start.waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
    if (await start.isVisible().catch(() => false)) await start.click();
    welcomed = true;
    await page.waitForTimeout(800);
    await page.goto(`${BASE}#notes`, { waitUntil: "domcontentloaded" });
    await page.goto(`${BASE}#note/${id}`, { waitUntil: "domcontentloaded" });
  }
  await page.getByText(title).first().waitFor({ timeout: 20000 });
  await page.locator(".bn-editor").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
}

/** 写真を 1 枚読ませ、一覧が出るまで待つ。戻り値は「ノートに入れる」のボタン */
async function readPhoto(photo) {
  currentPhoto = basename(photo, ".jpg");
  // 入口は右下の丸の中（上のバーには無い）。丸を開いてから押す
  await page.locator('[data-test="noteToolsToggle"]').click();
  await page.getByRole("button", { name: "手書きを取り込む" }).click();
  await page.locator('input[type=file][accept="image/*"]').setInputFiles(join(assets, photo));
  const apply = page.getByRole("button", { name: "ノートに入れる", exact: true });
  await apply.waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  return apply;
}

async function shoot(name) {
  const path = join(OUT, `${name}.png`);
  await page.screenshot({ path });
  console.log(`  ✓ ${path}`);
}

async function save() {
  await page.keyboard.press("Meta+s");
  await page.waitForTimeout(2500);
  // 本文の上に置くと、表の操作ハンドル（⠿・＋）が出て写る。右の工程の図の余白へ逃がす
  await page.mouse.move(1180, 330);
  await page.waitForTimeout(300);
}

// 手書きの写真（実際の筆跡）を 2 枚。1 枚目の一覧で、数値のある訂正の行（3 行目）を選んで撮る
async function handwriting() {
  console.log("== handwriting");
  await openNote("paper-a", "食パンの試作計画");
  for (const [k, photo] of ["IMG_1391-upright.jpg", "IMG_1392-upright.jpg"].entries()) {
    const apply = await readPhoto(photo);
    if (k === 0) {
      await page.locator("li:has(select)").nth(2).locator("p").first().click();
      await page.waitForTimeout(600);
      await shoot("paper-notes-review");
    }
    await apply.click();
    await page.waitForTimeout(2500);
  }
  await save();
  await shoot("paper-notes-result");
}

// 表のセルに書き込んだ写真（手書き風の書体で作った試料）を 2 枚。1 枚目で入れるセルのある行を選んで撮る
async function cells() {
  console.log("== cells");
  await openNote("paper-b", "食パンの試作計画 2 回目");
  for (const [k, photo] of ["sheet-B-1.jpg", "sheet-B-2.jpg"].entries()) {
    const apply = await readPhoto(photo);
    if (k === 0) {
      const cellRow = page.locator("li:has(select[aria-label='入れるセル'])").first();
      if (await cellRow.count()) await cellRow.locator("p").first().click();
      await page.waitForTimeout(600);
      await shoot("paper-notes-cells-review");
    }
    await apply.click();
    await page.waitForTimeout(2500);
  }
  await save();
  await shoot("paper-notes-cells-result");
}

// 手書きのページ（手書き風の書体で作った試料）を白紙のノートに入れる。英語 UI。書き起こしを確かめる画面を撮る
async function handwrittenPage() {
  console.log("== page");
  const record = join(assets, "transcribe-notebook-page.md");
  const enCtx = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    locale: "en-US",
    serviceWorkers: "block",
  });
  await enCtx.addInitScript((models) => {
    localStorage.setItem("graphium_locale", "en");
    localStorage.setItem("graphium-llm-models", JSON.stringify(models));
    localStorage.setItem("graphium-zoom-hint-dismissed", "1");
  }, MODELS);
  await enCtx.route("**/api/paper-notes/transcribe", async (route) => {
    if (!existsSync(record)) {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: `no record: ${record}` }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ markdown: readFileSync(record, "utf8").trim(), model: "claude-opus-5-5" }),
    });
  });
  await enCtx.route("**/api/paper-notes/locate", async (route) => {
    const boxes = join(assets, "locate-notebook-page.json");
    await route.fulfill(
      existsSync(boxes)
        ? { status: 200, contentType: "application/json", body: readFileSync(boxes, "utf8") }
        : { status: 500, contentType: "application/json", body: JSON.stringify({ error: `no record: ${boxes}` }) },
    );
  });
  const p = await enCtx.newPage();
  p.on("pageerror", (e) => console.log("  pageerror", String(e).slice(0, 200)));
  const url = `${BASE}#note/paper-page`;
  await p.goto(url, { waitUntil: "domcontentloaded" });
  const start = p.getByRole("button", { name: /Open Graphium|Graphium を開始/ });
  await start.waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
  if (await start.isVisible().catch(() => false)) await start.click();
  await p.waitForTimeout(800);
  await p.goto(`${BASE}#notes`, { waitUntil: "domcontentloaded" });
  await p.goto(url, { waitUntil: "domcontentloaded" });
  await p.locator(".bn-editor").first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(1500);
  await p.locator('[data-test="noteToolsToggle"]').click();
  await p.getByRole("button", { name: "Import handwriting" }).click();
  await p.locator('input[type=file][accept="image/*"]').setInputFiles(join(assets, "notebook-page.jpg"));
  await p.getByRole("button", { name: "Add to note", exact: true }).waitFor({ timeout: 60000 });
  await p.waitForTimeout(800);
  const path = join(OUT, "paper-notes-page-review.png");
  await p.screenshot({ path });
  console.log(`  ✓ ${path}`);
  await enCtx.close();
}

if (!only || only === "handwriting") await handwriting();
if (!only || only === "cells") await cells();
if (!only || only === "page") await handwrittenPage();
await browser.close();
