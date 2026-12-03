/**
 * マニュアル用スクリーンショット撮影（図ブロックと HTML の画面ブロック）
 *
 * manual/public/screenshots/ に次の 2 枚を出す。隔離データで起動した開発サーバーに英語 UI で入り、
 * `/` のメニューからブロックを置いて、対象ブロックだけを局所クリップで撮る。
 *   - note-diagram-block.png      … Diagram (Mermaid)。パン作りの手順の flowchart
 *   - note-html-preview-block.png … HTML preview。「Run and view」で動かしたベーカーズパーセント換算器
 *
 * 使い方:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <vite> --strictPort --host 127.0.0.1             # 別ターミナル
 *   node scripts/manual-screenshots-diagram-html.mjs --port <vite>
 *
 * オプション:
 *   --port <port>   開発サーバーのポート（既定 5961）
 *   --debug         途中経過の全画面スクリーンショットを出力先の隣に残す
 *
 * 罠:
 * - ウェルカムモーダル（Open Graphium）を先に閉じないと、クリックを横取りされる
 * - Service Worker を block しないと PWA の自動リロードが入力と競合する
 * - 図は <img>、HTML は隔離 iframe。読み込みが終わるまで待ってから撮る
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
const outDiagram = resolve(OUTPUT_DIR, "note-diagram-block.png");
const outHtml = resolve(OUTPUT_DIR, "note-html-preview-block.png");

const BASE_URL = `http://127.0.0.1:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 1400 };

const MERMAID = `flowchart LR
  A[Mix] --> B[First rise]
  B --> C[Shape]
  C --> D[Proof]
  D --> E[Bake]`;

const HTML = `<style>body{font-family:system-ui,sans-serif;margin:0;padding:16px;color:#2b2b2b}td,th{padding:6px 18px 6px 0;text-align:left;border-bottom:1px solid #ddd}input{width:100px;padding:4px 8px;margin-left:8px}</style>
<h3 style="margin:0 0 10px">Baker's percentage</h3>
<label>Flour (g)<input id="f" type="number" value="500"></label>
<table style="margin-top:12px;border-collapse:collapse"><tr><th>Ingredient</th><th>Baker's %</th><th>Amount (g)</th></tr>
<tr><td>Flour</td><td>100%</td><td id="a0"></td></tr><tr><td>Water</td><td>70%</td><td id="a1"></td></tr>
<tr><td>Salt</td><td>2%</td><td id="a2"></td></tr><tr><td>Yeast</td><td>1%</td><td id="a3"></td></tr></table>
<script>var p=[100,70,2,1],f=document.getElementById("f");function c(){for(var i=0;i<4;i++)document.getElementById("a"+i).textContent=((parseFloat(f.value)||0)*p[i]/100).toFixed(1)}f.oninput=c;c()</script>`;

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
const shot = async (name) => {
  if (debug) await page.screenshot({ path: outDiagram.replace(/\.png$/, `-debug-${name}.png`) });
};
console.log(`dev server: ${BASE_URL}`);
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}

await page.locator('textarea[placeholder="Note title"]').first().fill("Bread notes");
const editor = page.locator(".bn-editor").first();
await editor.click();
await page.keyboard.press("Enter");
await page.keyboard.press("ArrowUp");

// 空のブロックを置いて「Edit」→ 文を貼り付け（fill）→「Close」
const placeBlock = async (slash, testId) => {
  await page.locator(".bn-editor .bn-block-outer").last().click();
  // スラッシュメニューが開かないことがあるので、開くまで数回やり直す
  for (let i = 0; i < 4; i++) {
    await page.keyboard.type(`/${slash}`);
    const opened = await page.locator(".bn-suggestion-menu").first().waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false);
    if (opened) break;
    for (let k = 0; k < slash.length + 1; k++) await page.keyboard.press("Backspace");
    await page.locator(".bn-editor .bn-block-outer").last().click();
  }
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  const blk = page.locator(`[data-test="${testId}"]`).last();
  await blk.waitFor({ timeout: 10000 });
  await blk.getByRole("button", { name: "Insert an example", exact: true }).waitFor({ timeout: 10000 });
  await blk.getByRole("button", { name: "Insert an example", exact: true }).click();
  await blk.getByRole("button", { name: "Edit", exact: true }).click();
  return blk;
};

// 1. 図ブロック
let blk = await placeBlock("Diagram", "diagram-block");
await blk.locator("textarea").fill(MERMAID);
await blk.getByRole("button", { name: "Close", exact: true }).click();
await shot("diagram-placed");
blk = page.locator('[data-test="diagram-block"]').first();
// 描けるまで待つ（<img> の読み込み完了）
await page.waitForFunction(() => {
  const img = document.querySelector('[data-test="diagram-block"] img');
  return !!img && img.complete && img.naturalWidth > 0;
}, null, { timeout: 30000 });

const clipOf = async (box, pad = 12) => ({
  x: Math.max(0, box.x - pad),
  y: Math.max(0, box.y - pad),
  width: box.width + pad * 2,
  height: box.height + pad * 2,
});
const settle = async (which = "last") => {
  // ブロックの選択枠と空段落の案内文は写さない（画面の見た目は変えず、撮影だけ静かにする）
  await page.addStyleTag({
    content: `.bn-block-content.ProseMirror-selectednode > *, .ProseMirror-selectednode > .bn-block-content > *, .ProseMirror-selectednode, .bn-block-content *:focus-visible { outline: none !important; box-shadow: none !important; }
      .bn-inline-content[data-is-empty-and-focused]::before, .bn-inline-content.bn-is-empty::before, .bn-ic-empty::before { content: none !important; }`,
  });
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("span, div")) {
      if (el.children.length === 0 && el.textContent.trim() === "Unsaved") el.style.visibility = "hidden";
    }
  });
  // ホバー・選択の枠が写り込まないよう、マウスを画面左下の空きへ移しフォーカスも外す
  // ブロック選択の枠を外すため、画面下の余白をクリックする
  await page.locator(".bn-editor .bn-block-outer")[which]().click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(300);
  console.log("selected nodes:", await page.locator(".ProseMirror-selectednode").count());
  await page.mouse.move(5, VIEWPORT.height - 5);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(500);
};
await settle();
await page.screenshot({ path: outDiagram, clip: await clipOf(await blk.boundingBox()) });
console.log(`  ✓ ${outDiagram}`);

// 2. HTML preview ブロック
let hb = await placeBlock("HTML", "html-preview-block");
await hb.locator("textarea").fill(HTML);
await hb.getByRole("button", { name: "Close", exact: true }).click();
hb = page.locator('[data-test="html-preview-block"]').first();
await hb.getByRole("button", { name: "Run and view", exact: true }).click();
const frameEl = hb.locator("iframe").first();
await frameEl.waitFor({ state: "attached", timeout: 30000 });
const frame = await (await frameEl.elementHandle()).contentFrame();
await frame.waitForSelector("#a1", { timeout: 30000 });
await frame.waitForFunction(() => document.getElementById("a1")?.textContent === "350.0", null, { timeout: 10000 });
await shot("html-run");
await settle("first");
await page.screenshot({ path: outHtml, clip: await clipOf(await hb.boundingBox(), 4) });
console.log(`  ✓ ${outHtml}`);

await ctx.close();
await browser.close();
