/**
 * マニュアル用スクリーンショット撮影（画像に注釈を描く）
 *
 * ノートを作り、canvas で描いたパンの断面を貼り付け、注釈（矢印・文字・円・四角）を描いて
 * 編集中の状態（注釈のツールバーが画像の上に出ている）を局所クリップで撮る。
 *
 * 使い方:
 *   node scripts/manual-screenshots-image-annotations.mjs --port 5187
 *
 * 出力先: manual/public/screenshots/image-annotations.png
 *
 * 罠:
 * - ウェルカムモーダル（Open Graphium）は waitFor してから閉じる
 * - 画像は外から取らず、ページ内の canvas から PNG を作って paste イベントで貼る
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
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 5187;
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
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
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

// 2. canvas で描いた断面を貼り付ける
await page.locator(".bn-editor").first().click();
await page.waitForTimeout(300);
await page.evaluate(async () => {
  const c = document.createElement("canvas");
  c.width = 800;
  c.height = 480;
  const g = c.getContext("2d");
  g.fillStyle = "#e8d8c0";
  g.fillRect(0, 0, 800, 480);
  const ell = (cx, cy, rx, ry, col) => {
    g.fillStyle = col;
    g.beginPath();
    g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  };
  ell(400, 250, 340, 200, "#7a4a24");
  ell(400, 250, 315, 175, "#f3e2bd");
  const bubbles = [[300, 220, 52], [500, 190, 24], [560, 300, 20], [220, 310, 18], [420, 330, 14], [380, 150, 12], [610, 230, 10]];
  for (const [x, y, r] of bubbles) ell(x, y, r, r, "#ddc38f");
  const blob = await new Promise((res) => c.toBlob(res, "image/png"));
  const file = new File([blob], "crumb.png", { type: "image/png" });
  const dt = new DataTransfer();
  dt.items.add(file);
  const ed = document.querySelector(".bn-editor");
  ed.focus();
  ed.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
});
const img = page.locator("img.bn-visual-media").first();
await img.waitFor({ state: "visible", timeout: 15000 });
await page.waitForTimeout(1500);

// 3. 画像を選んで Annotate
await img.click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Annotate", exact: true }).click();
const toolbar = page.getByRole("toolbar", { name: "Image annotations" });
await toolbar.waitFor({ state: "visible", timeout: 5000 });
await page.waitForTimeout(400);

// 4. 注釈を描く（位置は画像の矩形に対する割合）
const box = await img.boundingBox();
const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
const btn = (name) => page.getByRole("button", { name, exact: true });
const drag = async (a, b) => {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
};
const typeAt = async (p, text) => {
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(300);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
};

// 色ボタンは選択中の注釈の色も変えるので、描くたびに選択を外す（選択ツール＋空き地クリック）
const deselect = async () => {
  await btn("Select and move").click();
  const p = at(0.96, 0.95);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(300);
};

// 朱の矢印: 一番大きな気泡（0.375, 0.458）を指し、根元に文字
await btn("Vermillion").click();
await btn("Arrow").click();
await drag(at(0.17, 0.12), at(0.335, 0.4));
await btn("Text").click();
await typeAt(at(0.04, 0.05), "Large air pocket");
await deselect();

// 橙の薄く塗った円: 別の気泡（0.625, 0.395）を囲む
await btn("Orange").click();
await btn("Ellipse").click();
await btn("Fill: outline only").click();
await drag(at(0.58, 0.31), at(0.67, 0.48));
await deselect();
// 塗りは次に作る図形にも効くので、選択を外してから戻す（薄く → 塗りつぶし → 枠だけ）
await btn("Fill: light").click();
await btn("Fill: solid").click();

// 白の四角: 皮の厚い所（左端）を囲み、近くに文字
await btn("White").click();
await btn("Rectangle").click();
await drag(at(0.06, 0.4), at(0.15, 0.65));
// ラベルは白い箱に黒い文字（顕微鏡像の元素名ラベルと同じ形）。
// 直前の四角が選ばれたままだと黒に変わるので、先に選択を外す
await deselect();
await btn("Black").click();
await btn("Text").click();
await btn("Text background: none").click();
await typeAt(at(0.04, 0.72), "Crust");
await deselect();

// 5. 編集中の状態を撮る
await page.mouse.move(1200, 850);
await page.waitForTimeout(500);
const tb = await toolbar.boundingBox();
const ib = await img.boundingBox();
const x0 = Math.max(0, Math.min(tb.x, ib.x) - PAD);
const y0 = Math.max(0, tb.y + 1);
const x1 = Math.max(tb.x + tb.width, ib.x + ib.width) + PAD;
const y1 = ib.y + ib.height + PAD;
const out = resolve(OUTPUT_DIR, "image-annotations.png");
await page.screenshot({ path: out, clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } });
console.log(`  ✓ ${out}`);

// 6. スタイル欄を開いた状態（ツールバーと欄だけ）を撮る
await btn("Style").click();
await page.waitForTimeout(400);
const panel = page.getByText("Line weight", { exact: true }).locator("xpath=ancestor::div[contains(@class,'shadow-sm')][1]");
const pb = await panel.boundingBox();
const tb2 = await toolbar.boundingBox();
const sx0 = Math.max(0, Math.min(tb2.x, pb.x) - PAD);
const sy0 = Math.max(0, tb2.y + 1);
const sx1 = Math.max(tb2.x + tb2.width, pb.x + pb.width) + PAD;
const sy1 = pb.y + pb.height + PAD;
const out2 = resolve(OUTPUT_DIR, "image-annotations-style.png");
await page.screenshot({ path: out2, clip: { x: sx0, y: sy0, width: sx1 - sx0, height: sy1 - sy0 } });
console.log(`  ✓ ${out2}`);
await btn("Style").click();

// 7. Done
await btn("Done").click();
await page.waitForTimeout(300);

await ctx.close();
await browser.close();
