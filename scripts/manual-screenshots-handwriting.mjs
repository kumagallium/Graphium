/**
 * マニュアル用スクリーンショット撮影（手書きの欄）
 *
 * ノートに 1 行書き、スラッシュメニューから手書きの欄を開き、パンの断面と赤い矢印を
 * page.mouse で描いて、書いている最中の姿（道具の列・紙・下の端）を局所クリップで撮る。
 *
 * 使い方:
 *   node scripts/manual-screenshots-handwriting.mjs --port 5184
 *
 * 出力先: manual/public/screenshots/handwriting-space.png
 *
 * 罠:
 * - 合成の PointerEvent は React に届かない。必ず page.mouse を使う
 * - move は 5〜8px 刻みで送る（近すぎる点は間引かれる）
 * - ノートは開発サーバーの保存先に書かれる。DATA_DIR は必ず隔離したものを使う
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
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 5184;
const BASE_URL = `http://localhost:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 900 };
const PAD = 16;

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

// 1. 新規ノート
await page.getByRole("button", { name: "+ Note", exact: true }).click();
await page.waitForTimeout(800);
await page.locator('textarea[placeholder="Note title"]').first().fill("Crumb check");
await page.waitForTimeout(300);

// 2. 本文 1 行 → 次の行でスラッシュメニュー → Handwriting
await page.locator(".bn-editor").first().click();
await page.waitForTimeout(300);
await page.keyboard.type("Crumb is open near the crust.");
await page.keyboard.press("Enter");
await page.keyboard.type("/Handwriting");
await page.waitForTimeout(600);
await page.keyboard.press("Enter");
const block = page.locator('[data-test="ink-block"]').first();
await block.waitFor({ state: "visible", timeout: 10000 });
const canvas = page.locator('[data-testid="ink-canvas"]').first();
await canvas.waitFor({ state: "visible", timeout: 5000 });
await block.scrollIntoViewIfNeeded();
await page.waitForTimeout(800);

// 3. 描く（page.mouse のみ）
const cb = await canvas.boundingBox();
const at = (fx, fy) => ({ x: cb.x + cb.width * fx, y: cb.y + cb.height * fy });
const stroke = async (pts) => {
  await page.mouse.move(pts[0].x, pts[0].y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.up();
  await page.waitForTimeout(80);
};
// 点列を 6px 以下の刻みに補間
const dense = (pts) => {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
};
const ellipse = (fcx, fcy, rx, ry, n = 48) => {
  const c = at(fcx, fcy);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push({ x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) });
  }
  return pts;
};
const wave = (fx, fy, len, amp, n = 40) => {
  const s = at(fx, fy);
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push({ x: s.x + (len * i) / n, y: s.y + amp * Math.sin((i / n) * Math.PI * 4) });
  return pts;
};
const H = cb.height;

await page.getByRole("button", { name: "Black", exact: true }).click().catch(() => {});
// パンの輪郭
await stroke(ellipse(0.3, 0.5, cb.width * 0.2, H * 0.36, 64));
// 気泡
for (const [fx, fy, r] of [[0.25, 0.42, 20], [0.33, 0.58, 14], [0.37, 0.4, 10], [0.22, 0.6, 12], [0.3, 0.5, 8]]) {
  await stroke(ellipse(fx, fy, r, r, 20));
}
// 矢印は赤
await page.getByRole("button", { name: "Red", exact: true }).click();
const a0 = at(0.55, 0.5), a1 = at(0.68, 0.5);
await stroke(dense([a0, a1]));
await stroke(dense([{ x: a1.x - 14, y: a1.y - 12 }, a1, { x: a1.x - 14, y: a1.y + 12 }]));
// 文字の代わりの波線 2 本
await page.getByRole("button", { name: "Black", exact: true }).click();
await stroke(wave(0.71, 0.42, 150, 8));
await stroke(wave(0.71, 0.58, 110, 8));

// 4. 撮影
await page.mouse.move(1200, 860);
await page.waitForTimeout(500);
const bb = await block.boundingBox();
const x0 = Math.max(0, bb.x - PAD);
const y0 = Math.max(0, bb.y - PAD - 60);
const x1 = bb.x + bb.width + PAD;
const y1 = bb.y + bb.height + PAD;
const out = resolve(OUTPUT_DIR, "handwriting-space.png");
await page.screenshot({ path: out, clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } });
console.log(`  ✓ ${out} (${Math.round(x1 - x0)}x${Math.round(y1 - y0)} css px)`);

await ctx.close();
await browser.close();
