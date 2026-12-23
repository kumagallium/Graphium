/**
 * マニュアル用スクリーンショット撮影（ダークモードのノート）
 *
 * 見本のノートを開き、設定の「Brightness」を実際に Dark へ変えてから撮る。
 *
 * 使い方:
 *   PORT=<api> node_modules/.bin/vite --port 5189 --strictPort   # 別ターミナル
 *   node scripts/manual-screenshots-dark.mjs --port 5189
 *
 * 出力先: manual/public/screenshots/dark-theme-note.png
 */
import { chromium } from "playwright";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../manual/public/screenshots/dark-theme-note.png");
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
await page.goto(`http://localhost:${port}/Graphium/app/?demo=examples-en#note/${NOTE_ID}`, { waitUntil: "domcontentloaded" });
await page.locator('[data-test="python-block"]').first().waitFor({ timeout: 60000 });

// 設定ボタンはアクセシビリティツリーから拾えないので、DOM から押す
await page.evaluate(() => {
  const b = Array.from(document.querySelectorAll("button")).find(
    (e) => (e.textContent || "").trim() === "Settings" || e.getAttribute("aria-label") === "Settings",
  );
  if (!b) throw new Error("設定ボタンが見つかりません");
  b.click();
});
const modal = page.locator('[data-modal-portal="true"]');
await modal.locator('select[aria-label="Brightness"]').selectOption("dark");
await modal.getByRole("button", { name: "Save", exact: true }).click();
await page.keyboard.press("Escape");
await page.waitForTimeout(1200);
if (!(await page.evaluate(() => document.documentElement.classList.contains("dark")))) throw new Error("暗い表示になっていません");
await page.mouse.move(1270, 790);
await page.screenshot({ path: OUT });
console.log(OUT);
await browser.close();
