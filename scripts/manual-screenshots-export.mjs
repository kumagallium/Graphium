/**
 * マニュアル用スクリーンショット撮影（書き出しの画面）
 *
 * 保存の形（ZIP ファイル／フォルダ）はデスクトップ版だけに出るので、Storybook の
 * Molecules/ExportDialog の CanWriteFolder を英語 UI で開き、フォルダを選んだ状態で画面だけを切り抜く。
 *   → manual/public/screenshots/export-dialog.png
 *
 * 使い方:
 *   pnpm exec storybook dev -p 6007 --ci --no-open   # 別ターミナルで起動
 *   node scripts/manual-screenshots-export.mjs --port 6007
 */
import { chromium } from "playwright";
import path from "path";

const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]) || 6006;
const OUT = path.resolve(import.meta.dirname, "../manual/public/screenshots/export-dialog.png");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 760 }, deviceScaleFactor: 2, locale: "en-US" });
await page.goto(
  `http://localhost:${port}/iframe.html?id=molecules-exportdialog--can-write-folder&viewMode=story&globals=locale:en`,
);
await page.getByText("Save as", { exact: true }).waitFor({ state: "visible" });
// 素材のファイルも入れ、保存の形でフォルダを選ぶ（上限なしの説明が出る状態）
await page.getByRole("checkbox").nth(3).check();
await page.getByRole("radio").nth(1).check();
await page.waitForTimeout(300);
// 画面（モーダル本体）だけを切り抜く。題の見出しから、いちばん近い枠を探す
const box = await page.evaluate(() => {
  const title = [...document.querySelectorAll("h1,h2,h3,div,span")].find((e) => e.textContent?.trim() === "Export" && e.children.length === 0);
  let el = title;
  while (el && !(el.getBoundingClientRect().height > 300)) el = el.parentElement;
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});
await page.screenshot({ path: OUT, clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 } });
console.log("saved", OUT, box);
await browser.close();
