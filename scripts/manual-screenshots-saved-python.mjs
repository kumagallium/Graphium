/**
 * マニュアル用スクリーンショット撮影（保存した Python コード）
 *
 * 見本のノートの Python ブロックでコードを保存し、ブロックのパネルと素材タブの一覧を撮る。
 *
 * 使い方:
 *   PORT=<api> node_modules/.bin/vite --port 5189 --strictPort   # 別ターミナル
 *   node scripts/manual-screenshots-saved-python.mjs --port 5189
 *
 * 出力先: manual/public/screenshots/python-saved-code.png, saved-python-list.png
 */
import { chromium } from "playwright";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../manual/public/screenshots");
const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 5189;
const NOTE_ID = "3de56495-837e-43c0-b29d-6da350d04fe6"; // Finding the lattice constant (sample)

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});
const page = await ctx.newPage();
page.setDefaultTimeout(30000);
await page.goto(`http://localhost:${port}/Graphium/app/?demo=examples-en#note/${NOTE_ID}`, { waitUntil: "domcontentloaded" });
const T = (n) => page.locator(`[data-test="${n}"]`);
const block = T("python-block").first();
await block.waitFor({ timeout: 60000 });
await block.evaluate((e) => e.scrollIntoView({ block: "center" }));
await page.waitForTimeout(800);
await T("python-saved-btn").first().click();
await T("python-saved-name").fill("Lattice constant");
await T("python-saved-note").fill("From the peak positions of a cubic crystal");
await T("python-saved-save").click();
await T("python-saved-same").waitFor();
// ⠿ のハンドルは写り込ませない
await page.addStyleTag({ content: ".bn-side-menu { visibility: hidden !important; }" });
await page.waitForTimeout(500);
const b = await block.boundingBox();
const p = await T("python-saved-same").evaluate((e) => {
  let x = e;
  while (x.parentElement && getComputedStyle(x).position !== "fixed" && getComputedStyle(x).position !== "absolute") x = x.parentElement;
  const r = x.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});
const top = Math.min(b.y, p.y) - 6;
const bottom = Math.max(b.y + b.height, p.y + p.height) + 16;
await page.screenshot({ path: `${DIR}/python-saved-code.png`, clip: { x: b.x - 16, y: top, width: b.width + 32, height: bottom - top } });

await page.keyboard.press("Escape");
await page.getByText("Materials", { exact: true }).first().click();
await page.getByRole("button", { name: /^Python code/ }).first().click();
await page.getByRole("button", { name: "Lattice constant", exact: true }).click();
await page.waitForTimeout(800);
// ブロックへ送ったときに外枠までずれるので、上端へ戻す
await page.evaluate(() => document.querySelectorAll("*").forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }));
await page.mouse.move(1270, 790);
await page.screenshot({ path: `${DIR}/saved-python-list.png`, clip: { x: 0, y: 0, width: 1280, height: 640 } });
await browser.close();
