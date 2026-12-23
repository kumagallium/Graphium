/**
 * マニュアル用スクリーンショット撮影（どの画面からでもメモ・素材に入れる入口）
 *
 * 右下の丸からメモを 1 件・写真を 1 枚入れ、ホームに戻って丸を開いた姿を撮る。
 *
 * 使い方:
 *   node scripts/manual-screenshots-capture-dock.mjs --port 5973
 *
 * 出力先: manual/public/screenshots/capture-dock-open.png
 *
 * 罠:
 * - メモと写真は開発サーバーの保存先に書かれる。DATA_DIR は必ず隔離した、空のものを使う
 * - 写真は hidden の input[type=file] で選ぶ。filechooser を待って setFiles する
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = resolve(__dirname, "../manual/public/screenshots");
mkdirSync(OUTPUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 5973;
const BASE_URL = `http://localhost:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 640 };

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});
const page = await ctx.newPage();
console.log(`dev server: ${BASE_URL}`);
await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 120000 });
const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}
await page.waitForTimeout(1500);

// 最初の画面は新しいノート。ノートの中の丸は書く道具なので、素材に入れる丸はホームで開く
await page.getByRole("button", { name: "Home" }).first().click();
await page.waitForTimeout(1500);

const toggle = page.locator('[data-dock-scope="app"] [data-test="noteToolsToggle"]');
const tool = (id) => page.locator(`[data-dock-scope="app"] [data-test="noteTool-${id}"]`);

// 1. メモを 1 件
await toggle.click();
await tool("memo").click();
const memoBox = page.locator("textarea").last();
await memoBox.waitFor({ state: "visible", timeout: 5000 });
await memoBox.fill("Second rise ran 10 min long. Try 45 min next time.");
await page.keyboard.press("Meta+Enter");
await page.waitForTimeout(1500);

// 2. 写真を 1 枚（パンの断面の絵を画面の中で作る）
const png = await page.evaluate(async () => {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 420;
  const g = c.getContext("2d");
  g.fillStyle = "#f4ecdf";
  g.fillRect(0, 0, 640, 420);
  g.fillStyle = "#b9824a";
  g.beginPath();
  g.ellipse(320, 215, 250, 150, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#f0dcb8";
  g.beginPath();
  g.ellipse(320, 215, 228, 130, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#d9bd8c";
  for (const [x, y, r] of [[230, 180, 26], [300, 250, 18], [380, 170, 22], [430, 240, 14], [270, 120, 12], [350, 290, 10], [180, 240, 16], [470, 190, 10]]) {
    g.beginPath();
    g.ellipse(x, y, r * 1.2, r, 0, 0, Math.PI * 2);
    g.fill();
  }
  const blob = await new Promise((done) => c.toBlob(done, "image/png"));
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
});
await toggle.click();
const chooser = page.waitForEvent("filechooser");
await tool("capturePhoto").click();
await (await chooser).setFiles({ name: "crumb-cross-section.png", mimeType: "image/png", buffer: Buffer.from(png) });
await page.getByText("Added to materials").first().waitFor({ state: "visible", timeout: 15000 });
// 知らせが消えるのを待つ
await page.waitForTimeout(4000);

// 3. ホームで丸を開いて撮る
await page.getByRole("button", { name: "Home", exact: true }).first().click();
await page.waitForTimeout(2500);
await toggle.click();
await page.mouse.move(700, 80);
await page.waitForTimeout(600);
const main = await page.evaluate(() => {
  // 左ナビを除いた本体の左端
  const aside = document.querySelector("aside");
  return aside ? Math.round(aside.getBoundingClientRect().right) : 300;
});
const out = resolve(OUTPUT_DIR, "capture-dock-open.png");
await page.screenshot({ path: out, clip: { x: main, y: 0, width: VIEWPORT.width - main, height: VIEWPORT.height } });
console.log(`  ✓ ${out} (${VIEWPORT.width - main}x${VIEWPORT.height} css px)`);

await ctx.close();
await browser.close();
