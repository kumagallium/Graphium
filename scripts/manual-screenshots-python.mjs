/**
 * マニュアル用スクリーンショット撮影（Python ブロック）
 *
 * manual/public/screenshots/ に次の 2 枚を出す。隔離データで起動した開発サーバーに英語 UI で入り、
 * `/python` でブロックを置き、実行して、対象ブロックだけを局所クリップで撮る。
 *   - note-python-block.png       … コードと出力（テキストと図）。パン生地の膨らみを numpy で平均して matplotlib で線にする
 *   - note-python-kept-result.png … 「Last run」の行と、コードを変えたあとの「The code has changed」
 *
 * 前提: Python の実行環境（Pyodide と numpy・matplotlib）が隔離 DATA_DIR に導入済みであること
 * （未導入なら、このスクリプトが「Enable Python」を押して導入する。ネットワークが要る）。
 *
 * 使い方:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <vite> --strictPort --host 127.0.0.1             # 別ターミナル
 *   node scripts/manual-screenshots-python.mjs --port <vite>
 *
 * オプション:
 *   --port <port>   開発サーバーのポート（既定 5961）
 *   --debug         途中経過の全画面スクリーンショットを出力先の隣に残す
 *
 * 罠:
 * - ウェルカムモーダル（Open Graphium）を先に閉じないと、クリックを横取りされる
 * - Service Worker を block しないと PWA の自動リロードが入力と競合する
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
const outBlock = resolve(OUTPUT_DIR, "note-python-block.png");
const outKept = resolve(OUTPUT_DIR, "note-python-kept-result.png");

const BASE_URL = `http://127.0.0.1:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 1400 };

// 値は作り物。3 つのボウルで生地の高さ（cm）を測り、発酵時間ごとに平均する
const CODE = `import numpy as np
import matplotlib.pyplot as plt

hours = [0, 1, 2, 3, 4]
# dough height (cm) in three bowls, measured every hour
bowls = np.array([[4.0, 5.1, 6.6, 8.2, 9.1],
                  [4.0, 5.4, 7.0, 8.7, 9.6],
                  [4.0, 5.0, 6.3, 7.9, 8.8]])
mean = bowls.mean(axis=0)
print("mean height (cm):", mean.round(1))

plt.figure(figsize=(5, 2.4))
plt.plot(hours, mean, marker="o")
plt.xlabel("proofing time (h)")
plt.ylabel("dough height (cm)")
plt.tight_layout()`;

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
  if (debug) await page.screenshot({ path: outBlock.replace(/\.png$/, `-debug-${name}.png`) });
};
console.log(`dev server: ${BASE_URL}`);
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}

await page.locator('textarea[placeholder="Note title"]').first().fill("Dough rise");
const editor = page.locator(".bn-editor").first();
await editor.click();
// 1 行目の段落（撮るときにここをクリックして、ブロックの選択枠を外す）
await page.keyboard.type("Dough height after each hour of proofing");
await page.keyboard.press("Enter");

// ブロックを置く（スラッシュメニューが開かないことがあるので、開くまで数回やり直す）
await page.locator(".bn-editor .bn-block-outer").last().click();
for (let i = 0; i < 4; i++) {
  await page.keyboard.type("/Python");
  const opened = await page.locator(".bn-suggestion-menu").first().waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false);
  if (opened) break;
  for (let k = 0; k < 8; k++) await page.keyboard.press("Backspace");
  await page.locator(".bn-editor .bn-block-outer").last().click();
}
await page.waitForTimeout(400);
await page.keyboard.press("Enter");
const blk = page.locator('[data-test="python-block"]').first();
await blk.waitFor({ timeout: 10000 });
await shot("placed");

// 実行環境が未導入なら入れる（約 13 MB）
const install = blk.locator('[data-test="python-install"]');
if (await install.count()) {
  await install.click();
  await page.waitForFunction(() => !document.querySelector('[data-test="python-install"]'), null, { timeout: 240000 });
}
const runBtn = blk.locator('[data-test="python-run"]');
await runBtn.waitFor({ timeout: 10000 });

await blk.locator("textarea").fill(CODE);
// コードが全部見える高さにする（入力欄は縦に引き伸ばせる）
const fitCode = () =>
  blk.locator("textarea").evaluate((el) => {
    el.style.height = `${el.scrollHeight + 4}px`;
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
await fitCode();
await page.waitForTimeout(400);
await page.waitForFunction(() => !document.querySelector('[data-test="python-run"]')?.disabled, null, { timeout: 30000 });
await runBtn.click();
// 実行が終わって、残した結果（最後の実行の行つき）が出るまで待つ。初回は numpy・matplotlib の読み込みで時間がかかる
await blk.locator('[data-test="python-last-run"]').waitFor({ timeout: 240000 });
await blk.locator("img").first().waitFor({ timeout: 30000 });
await page.waitForFunction(() => {
  const img = document.querySelector('[data-test="python-block"] img');
  return !!img && img.complete && img.naturalWidth > 0;
}, null, { timeout: 30000 });
await shot("ran");

const clipOf = async (box, pad = 6) => ({
  x: Math.max(0, box.x - pad),
  y: Math.max(0, box.y - pad),
  width: box.width + pad * 2,
  height: box.height + pad * 2,
});
const settle = async () => {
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
  // ブロックの選択枠が写り込まないよう、1 行目の段落をクリックして選択を外し、マウスを画面の隅へ移す
  await page.locator(".bn-editor .bn-block-outer").first().click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(300);
  await page.mouse.move(5, VIEWPORT.height - 5);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(500);
};

// 1 枚目: コードと出力と図
await settle();
await page.screenshot({ path: outBlock, clip: await clipOf(await blk.boundingBox()) });
console.log(`  ✓ ${outBlock}`);

// 2 枚目: コードを変えると、残した結果に「前のコードの結果」の注意が出る（1 行だけ直す）
const ta = blk.locator("textarea");
await ta.fill(CODE.replace('marker="o"', 'marker="s"'));
await fitCode();
await blk.locator('[data-test="python-output-stale"]').waitFor({ timeout: 10000 });
await shot("stale");
await settle();
// 行と注意を含む出力の部分だけを撮る（ブロックの上端のコードは 1 枚目と同じなので入れない）
const savedBox = await blk.locator('[data-test="python-saved-output"]').boundingBox();
const lastBox = await blk.locator('[data-test="python-last-run"]').boundingBox();
if (!savedBox || !lastBox) throw new Error("python-saved-output / python-last-run が見つからない");
const top = Math.min(savedBox.y, lastBox.y);
const bottom = Math.max(savedBox.y + savedBox.height, lastBox.y + lastBox.height);
await page.screenshot({
  path: outKept,
  clip: await clipOf({ x: Math.min(savedBox.x, lastBox.x), y: top, width: Math.max(savedBox.width, lastBox.width), height: bottom - top }, 3),
});
console.log(`  ✓ ${outKept}`);

await ctx.close();
await browser.close();
