/**
 * マニュアル用スクリーンショット撮影（MCP App ブロックの設定状態）
 *
 * manual/public/screenshots/note-tool-panel-setup.png の 1 枚。隔離データで起動した
 * 開発サーバーに英語 UI で入り、ノートに表（Solvent / Boiling point / Note）を作り、
 * その下に `/` → 「Custom block」でブロックを置く。サーバー chempane・道具
 * 「Draw several structures」を選び、Molecules を「From a table column」で
 * Solvent 列から埋めて、表とブロックだけを局所クリップで撮る。
 *
 * 使い方:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <vite> --strictPort --host 127.0.0.1             # 別ターミナル
 *   node scripts/manual-screenshots-mcp-app.mjs --port <vite>
 *   （uvx が PATH に無いときは UVX=<uvx のパス> を付ける）
 *
 * オプション:
 *   --port <port>   開発サーバーのポート（既定 5961）
 *   --out <path>    出力先（既定 manual/public/screenshots/note-tool-panel-setup.png）
 *   --debug         途中経過の全画面スクリーンショットを出力先の隣に残す
 *
 * 罠:
 * - chempane は stdio の MCP サーバー（uvx chempane）。初回は取得に時間がかかる
 * - ウェルカムモーダル（Open Graphium）を先に閉じないと、クリックを横取りされる
 * - Service Worker を block しないと PWA の自動リロードが入力と競合する
 * - `/` と表の入力は Playwright のキーボードで打つ（ProseMirror に届く）
 * - 3001 番（本番 sidecar）と本物のデータには繋がない。API は隔離 DATA_DIR で別ポート
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = resolve(__dirname, "../manual/public/screenshots");
mkdirSync(OUTPUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const debug = args.includes("--debug");
const port = parseInt(opt("--port", "5961"), 10);
const out = resolve(opt("--out", resolve(OUTPUT_DIR, "note-tool-panel-setup.png")));

const BASE_URL = `http://127.0.0.1:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 1400 };

const SETTINGS = {
  mcpServers: [
    {
      type: "stdio",
      id: "chempane",
      name: "chempane",
      command: process.env.UVX ?? "uvx",
      args: ["chempane"],
      enabled: true,
    },
  ],
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript((settings) => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
  localStorage.setItem("graphium-settings", JSON.stringify(settings));
}, SETTINGS);

const page = await ctx.newPage();
const shot = async (name) => {
  if (debug) await page.screenshot({ path: out.replace(/\.png$/, `-debug-${name}.png`) });
};
console.log(`dev server: ${BASE_URL}`);
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}

await page.locator('textarea[placeholder="Note title"]').first().fill("Solvent comparison");
const editor = page.locator(".bn-editor").first();
await editor.click();
// 表の下に空の段落を残しておく（表の次にカーソルを置くため）
await page.keyboard.press("Enter");
await page.keyboard.press("ArrowUp");

// 表を置く。スラッシュの Table は 2 行しか作れず Tab でも行が増えないので、
// HTML の表を合成 paste で流し込む（ProseMirror が表ブロックとして読む）
await page.evaluate(() => {
  const html =
    "<table><tbody>" +
    "<tr><th>Solvent</th><th>Boiling point (°C)</th><th>Note</th></tr>" +
    "<tr><td>ethanol</td><td>78</td><td>polar</td></tr>" +
    "<tr><td>acetone</td><td>56</td><td>polar</td></tr>" +
    "</tbody></table>";
  const dt = new DataTransfer();
  dt.setData("text/html", html);
  dt.setData("text/plain", "Solvent\tBoiling point (°C)\tNote\nethanol\t78\tpolar\nacetone\t56\tpolar");
  document.querySelector(".bn-editor[contenteditable=true], .bn-editor [contenteditable=true]").dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
  );
});
await page.waitForTimeout(1000);
await shot("table-filled");

// 表の外（下）に出て MCP App ブロックを置く
// 表ブロックの下の空白をクリックすると BlockNote が末尾に段落を足してカーソルを置く
const lastBlock = page.locator(".bn-editor .bn-block-outer").last();
await lastBlock.click();
await page.waitForTimeout(400);
await shot("after-table");
await page.keyboard.type("/Custom block");
await page.waitForTimeout(600);
await shot("slash-typed");
await page.locator(".bn-suggestion-menu").first().waitFor({ state: "visible", timeout: 10000 });
await page.waitForTimeout(400);
await page.keyboard.press("Enter");
await page.locator('[data-test="customBlockSetup"]').first().waitFor({ timeout: 10000 });
await shot("block-placed");

// サーバー・道具を選ぶ（chempane の道具一覧の取得は初回に時間がかかる）
const block = page.locator(".bn-block-content", { hasText: "Custom block" }).first();
// 置いた直後は作り方を選ぶタイル。「A connected tool」を押すと設定の欄（select）が開く
await block.getByRole("button", { name: /A connected tool/ }).click();
const selects = block.locator("select");
await selects.nth(0).selectOption({ label: "chempane" });
await page.getByText("Draw several structures").first().waitFor({ state: "attached", timeout: 180000 });
await selects.nth(1).selectOption({ label: "Draw several structures" });
await page.getByText("One value per line").first().waitFor({ timeout: 10000 });

// Molecules を「From a table column」→ Solvent 列で埋める
await block.getByText("From a table column", { exact: true }).click();
await shot("column-picker");
await block.locator("select").filter({ hasText: "Solvent" }).last().selectOption({ label: "Solvent" });
await block.getByRole("button", { name: "Fill in", exact: true }).click();
await page.waitForTimeout(800);
await shot("filled");

// 表とブロックだけを局所クリップ
await page.evaluate(() => {
  for (const el of document.querySelectorAll("span, div")) {
    if (el.children.length === 0 && el.textContent.trim() === "Unsaved") el.style.visibility = "hidden";
  }
});
// ホバー・選択の枠が写り込まないよう、マウスを画面左下の空きへ移しフォーカスも外す
await page.mouse.move(5, VIEWPORT.height - 5);
await page.evaluate(() => document.activeElement?.blur());
await page.waitForTimeout(500);
const tb = await editor.locator("table").first().boundingBox();
const bb = await block.boundingBox();
const pad = 12;
const clip = {
  x: Math.max(0, Math.min(tb.x, bb.x) - pad),
  y: Math.max(0, tb.y - pad),
  width: Math.max(tb.x + tb.width, bb.x + bb.width) - Math.min(tb.x, bb.x) + pad * 2,
  height: bb.y + bb.height - tb.y + pad * 2,
};
await page.screenshot({ path: out, clip });
console.log(`  ✓ ${out}`);

await ctx.close();
await browser.close();
