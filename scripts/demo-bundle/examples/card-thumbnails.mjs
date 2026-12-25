/**
 * アプリの中に並べる見本の縮小図を撮る（日本語と英語）。
 *
 * 使い方:
 *   node scripts/demo-bundle/examples/card-thumbnails.mjs --port 5189 [--only calc]
 *
 * 出力: public/demo/thumbs/<key>-<ja|en>.jpg（640 × 360）。マニュアルの図は thumbnails.mjs。
 */
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "fs";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const BASE = `http://localhost:${opt("--port") ?? "5189"}/Graphium/app/`;
const OUT = new URL("../../../public/demo/thumbs/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const notes = JSON.parse(readFileSync(new URL("notes.json", import.meta.url), "utf8")).notes.filter(
  (n) => !opt("--only") || n.key === opt("--only"),
);

// 見どころのブロックと、切り取る幅（小さいほど大きく写る）
const FOCUS = {
  "sem-eds": ["img.bn-visual-media", 600],
  "xrd-scan": ["[data-test=chart-block]", 640],
  procedure: ['[data-content-type="step"]', 640],
  calc: ['[data-content-type="calc"]', 720],
  python: ['[data-content-type="python"]', 720],
  "math-diagram": ['[data-content-type="diagram"]', 820],
  reading: ['[data-content-type="quote"], blockquote', 720],
};

const browser = await chromium.launch();
async function shoot(lang) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 1000 },
    deviceScaleFactor: 1,
    locale: lang === "ja" ? "ja-JP" : "en-US",
    serviceWorkers: "block",
  });
  await ctx.addInitScript((l) => localStorage.setItem("graphium_locale", l), lang);
  const page = await ctx.newPage();
  for (const n of notes) {
    await page.goto(`${BASE}?demo=examples-${lang}#note/${n.id}`, { waitUntil: "domcontentloaded" });
    const [selector, width] = FOCUS[n.key];
    const target = page.locator(`.bn-editor ${selector}`).first();
    await target.waitFor({ timeout: 40000 });
    await page.waitForTimeout(3000);
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.mouse.move(5, 990);
    await page.waitForTimeout(700);
    const box = await target.boundingBox();
    const height = (width * 9) / 16;
    // ブロックが図より低ければ上下の本文も写し、高ければ上端から切る
    const y = box.height < height ? box.y - (height - box.height) / 2 : box.y - 4;
    await page.screenshot({
      path: `${OUT}${n.key}-${lang}.jpg`,
      type: "jpeg",
      quality: 82,
      clip: { x: box.x - Math.max(0, (width - box.width) / 2), y: Math.min(Math.max(y, 90), 1000 - height), width, height },
    });
  }
  await ctx.close();
}
await Promise.all(["ja", "en"].map(shoot));
await browser.close();
