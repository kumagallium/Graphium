/**
 * マニュアル用スクリーンショット撮影（本文の用語の印と小窓）
 *
 * 英語・パン作り世界観のストーリーを Playwright で開き、印をクリックして
 * 小窓を出してから、本文と小窓をまとめて切り抜く。
 *   - Features/TermMention/TermMentionText の English
 *     → manual/public/screenshots/term-marks.png
 *
 * 使い方:
 *   pnpm exec storybook dev -p 6011 --ci --no-open   # 別ターミナルで起動
 *   node scripts/manual-screenshots-term-marks.mjs --port 6011
 *
 * オプション:
 *   --port <port>   Storybook のポート（既定 6006）
 */
import { chromium } from "playwright";
import path from "path";

const args = process.argv.slice(2);
const port = Number(args[args.indexOf("--port") + 1]) || 6006;
const OUT = path.resolve(import.meta.dirname, "../manual/public/screenshots/term-marks.png");
const PAD = 16;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 2, locale: "en-US" });
const page = await context.newPage();

await page.goto(`http://localhost:${port}/iframe.html?id=features-termmention-termmentiontext--english&viewMode=story`, {
  waitUntil: "load",
  timeout: 600000,
});
// 初回はストーリーのコンパイルに時間がかかる
const mark = page.getByRole("button", { name: "Term: Bench rest" });
await mark.waitFor({ state: "visible", timeout: 600000 });

// 3 段落目は「当たらない語」の確認用なので、図からは外す
const text = page.locator("#storybook-root p");
await text.nth(2).evaluate((el) => {
  el.style.display = "none";
});

await mark.click();
const popover = page.locator('[data-test="termPopover"]');
await popover.waitFor({ state: "visible" });
await page.waitForTimeout(500);

// 本文と小窓を囲む矩形
const boxes = [await text.nth(0).boundingBox(), await text.nth(1).boundingBox(), await popover.boundingBox()];
const x = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x)) - PAD));
const y = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - PAD));
const right = Math.ceil(Math.max(...boxes.map((b) => b.x + b.width)) + PAD);
const bottom = Math.ceil(Math.max(...boxes.map((b) => b.y + b.height)) + PAD);
await page.screenshot({ path: OUT, clip: { x, y, width: right - x, height: bottom - y } });
console.log(`saved: ${OUT}`);

await browser.close();
