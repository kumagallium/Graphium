/**
 * 見本集のページのサムネイルを撮る（英語の見本 examples-en を、動いている dev サーバーで開く）。
 *
 * 使い方:
 *   node scripts/demo-bundle/examples/thumbnails.mjs --port 5189 [--only calc]
 *
 * 出力: manual/public/screenshots/example-<key>.png（1 本につき 1 枚）。
 * 各ノートで「その見本の見どころ」のブロックを上端に寄せ、エディタの本文の幅で切り取る。
 */
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const port = args.includes("--port") ? args[args.indexOf("--port") + 1] : "5189";
const BASE = `http://localhost:${port}/Graphium/app/`;
const OUT = resolve(__dirname, "../../../manual/public/screenshots");
mkdirSync(OUT, { recursive: true });

const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const all = JSON.parse(readFileSync(resolve(__dirname, "notes.json"), "utf8")).notes;
const notes = only ? all.filter((n) => n.key === only) : all;
if (notes.length === 0) {
  console.error(`--only ${only} に一致する見本がありません`);
  process.exit(1);
}

// 見どころのブロック（上端に寄せるもの）。見つからなければノートの先頭から撮る
const FOCUS = {
  "sem-eds": "img.bn-visual-media",
  "xrd-scan": "[data-test=chart-block]",
  procedure: '[data-content-type="step"]',
  calc: '[data-content-type="calc"]',
  python: '[data-content-type="python"]',
  "math-diagram": '[data-content-type="math"]',
  reading: '[data-content-type="quote"], blockquote',
};
// 切り取る高さ。計算は、下のメモの 1 行目までで切る（2 行目の途中で切れるため）
const CLIP_HEIGHT = 520;
const CLIP_HEIGHTS = { calc: 500 };

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
});
const page = await ctx.newPage();

for (const n of notes) {
  await page.goto(`${BASE}?demo=examples-en#note/${n.id}`, { waitUntil: "networkidle" });
  // 見本の読み込み・図や数式の描画を待つ
  await page.waitForSelector(".bn-editor", { timeout: 30000 });
  await page.waitForTimeout(2500);
  // 右のパネル（工程グラフなど）が開いていれば、そのまま写す（見本の見どころの一部）
  const focus = page.locator(FOCUS[n.key] ?? ".bn-editor").first();
  const target = (await focus.count()) > 0 ? focus : page.locator(".bn-editor").first();
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.mouse.move(5, 890);
  await page.waitForTimeout(800);
  // 切り取る範囲: 見どころのブロックの少し上から、本文の列（手順のノートは右の工程グラフまで）。
  // 上端は、ノートの本文が流れる枠（スクロールする枠）の上端より上には出さない（帯や題の行を写さない）
  const clip = await target.evaluate((el, [key, clipHeight]) => {
    const box = el.getBoundingClientRect();
    const editor = document.querySelector(".bn-editor").getBoundingClientRect();
    let sc = el.parentElement;
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    const frameTop = sc ? sc.getBoundingClientRect().top : 0;
    const top = Math.max(frameTop + 4, box.top - 72);
    const left = Math.max(0, editor.left - 40);
    // 右端の細い道具の列（幅 48px 程度）は写さない
    const right = key === "procedure" ? window.innerWidth - 56 : Math.min(window.innerWidth - 56, editor.right + 40);
    return { x: left, y: top, width: right - left, height: Math.min(clipHeight, window.innerHeight - top) };
  }, [n.key, CLIP_HEIGHTS[n.key] ?? CLIP_HEIGHT]);
  const out = resolve(OUT, `example-${n.key}.png`);
  await page.screenshot({ path: out, clip });
  console.log(`  ✓ ${out}`);
}

await browser.close();
