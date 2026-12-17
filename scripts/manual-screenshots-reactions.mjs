/**
 * マニュアル用スクリーンショット撮影（リアクション）
 *
 * - knowledge-reactions: ナレッジ一覧（知見）の「Reactions」列。数行にリアクションが付いた状態
 *
 * 使い方（API とフロントは別々に起動し、PORT は両方に渡す）:
 *   node scripts/manual-screenshots-reactions.mjs --seed <DATA_DIR>          # 見本（bread-en）を隔離 DATA_DIR に書き出す（サーバー起動前）
 *   DATA_DIR=<DATA_DIR> PORT=3023 node_modules/.bin/tsx --env-file .env src/server/index.ts
 *   PORT=3023 node_modules/.bin/vite --port 5193 --strictPort
 *   node scripts/manual-screenshots-reactions.mjs --port 5193
 *
 * オプション:
 *   --seed <dir>  見本を書き出して終了する
 *   --port <port> 開発サーバーのポート（既定 5193）
 *   --out <dir>   出力先（既定 manual/public/screenshots）
 *
 * 前提: 英語 UI・見本はパン作り。AI は呼ばない。リアクションは UI のボタンを押して付ける。
 * 罠:
 * - ウェルカムモーダル（Open Graphium）は出るのを waitFor してから閉じる
 * - Service Worker を block しないと PWA の自動リロードが click と競合する
 * - 撮影前にマウスを空きへ逃がす（hover 跡・ツールチップ防止）
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, readFileSync } from "fs";
import { resolve, dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i !== -1 ? args[i + 1] : d;
};

const seedDir = opt("--seed", null);
if (seedDir) {
  const bundle = JSON.parse(readFileSync(resolve(__dirname, "../public/demo/bread-en.json"), "utf8"));
  for (const [sub, list] of [["notes", bundle.notes], ["wiki", bundle.wiki]]) {
    mkdirSync(join(seedDir, sub), { recursive: true });
    for (const e of list) writeFileSync(join(seedDir, sub, `${e.id}.json`), JSON.stringify(e.doc));
  }
  console.log(`seeded: ${bundle.notes.length} notes, ${bundle.wiki.length} wiki -> ${seedDir}`);
  process.exit(0);
}

const port = parseInt(opt("--port", "5193"), 10);
const OUT = resolve(opt("--out", resolve(__dirname, "../manual/public/screenshots")));
mkdirSync(OUT, { recursive: true });
const BASE_URL = `http://127.0.0.1:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 800 };

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" });
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
  // 知見は既定でオフなので、オンにした状態で撮る
  localStorage.setItem("graphium-settings", JSON.stringify({ claimsOptInV1: true, features: { claims: true } }));
});
const page = await ctx.newPage();
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}

// ナレッジ → Claims の一覧
await page.getByRole("tab", { name: "Knowledge", exact: true }).first().click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: /^Claims/ }).first().click();
await page.waitForTimeout(1500);

// 先頭から 5 行に付ける: 納得だけ・ワクワクだけ・両方 が混ざるように
const plan = [["Makes sense"], ["Spark"], ["Makes sense", "Spark"], [], ["Spark"]];
const rows = page.locator('[role="group"][aria-label="Reactions"]');
await rows.first().waitFor({ state: "visible", timeout: 15000 });
for (let i = 0; i < plan.length; i++) {
  for (const name of plan[i]) {
    await rows.nth(i).getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(250);
  }
}
await page.waitForTimeout(800);
await page.mouse.move(1000, 790);
await page.waitForTimeout(400);

// 見出し〜数行の局所クリップ
const header = await page.getByText("Reactions", { exact: true }).first().boundingBox();
const lastRow = await rows.nth(plan.length - 1).boundingBox();
const top = 0;
const bottom = Math.ceil(lastRow.y + lastRow.height + 24);
console.log("header", header, "last", lastRow);
await page.screenshot({
  path: resolve(OUT, "knowledge-reactions.png"),
  clip: { x: 256, y: top, width: VIEWPORT.width - 256, height: bottom - top },
});
console.log("saved knowledge-reactions.png");
await browser.close();
