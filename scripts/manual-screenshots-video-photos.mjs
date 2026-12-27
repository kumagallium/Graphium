/**
 * マニュアル用スクリーンショット撮影（動画から写真を取り出す）
 *
 * パン作りのノートをめくる見本の動画を作り、素材に入れて、ページを拾い終えた姿を撮る。
 *
 * 使い方:
 *   node scripts/manual-screenshots-video-photos.mjs --port 5231
 *
 * 出力先: manual/public/screenshots/photos-from-video.png
 *
 * 罠:
 * - 動画は開発サーバーの保存先に書かれる。DATA_DIR は必ず隔離した、空のものを使う
 * - H.264 を読むので WebKit で撮る（Playwright の Chromium は読めない）。動画作りに ffmpeg を使う
 * - 実際のノートの動画は使わない（氏名や研究の内容が写る）
 */
import { webkit } from "playwright";
import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { resolve, dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = resolve(__dirname, "../manual/public/screenshots");
mkdirSync(OUTPUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const portIdx = args.indexOf("--port");
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 5231;
const BASE_URL = `http://localhost:${port}/Graphium/app/`;

// 見開き [左の題, 左の行, 右の題, 右の行]
const SPREADS = [
  ["Country loaf, bake 1", ["Bread flour 400 g", "Whole wheat 100 g", "Water 350 g", "Salt 10 g", "Starter 100 g"], "Mixing", ["Autolyse 40 min", "Dough 24 C", "Sticky, hard to fold", "3 folds, 30 min apart"]],
  ["First rise", ["Start 9:10", "Room 23 C", "End 13:40", "Grew about 1.6 times"], "Shaping", ["Bench rest 20 min", "Tight round", "Rice flour in the basket"]],
  ["Baking", ["Oven 250 C, lid on 20 min", "Then 230 C, 22 min", "Core 97 C"], "Result", ["Good ear", "Crumb a little tight", "Try a longer rise"]],
  ["Country loaf, bake 2", ["Water 365 g (73%)", "Other amounts the same", "Dough 25 C"], "First rise", ["Start 8:50", "End 14:20", "Grew about 1.9 times", "Bubbles on the side"]],
  ["Second rise", ["In the fridge 14 h", "4 C", "Poke test: slow return"], "Baking", ["Same as bake 1", "Browned faster", "Lid off at 18 min next time"]],
  ["Comparing 1 and 2", ["Height 7.5 cm / 9.0 cm", "Loss 14% / 15%", "Crumb: 2 is more open"], "Next", ["Keep 73% water", "Rye 10% instead of wheat", "More steam at the start"]],
];

const dir = mkdtempSync(join(tmpdir(), "graphium-video-photos-"));
const browser = await webkit.launch({ headless: true });
try {
  // 1. 見開きの絵を描き、めくる動きでつなぐ。罫線がぴったり重なると「前と同じ？」が付くので、少しずつ傾ける
  const HOLD = 2.4;
  const TURN = 0.6;
  const draw = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  for (const [i, [lt, ll, rt, rl]] of SPREADS.entries()) {
    const page = (title, lines, n) => `<section><h1>${title}</h1>${lines.map((l) => `<p>${l}</p>`).join("")}<i>${n}</i></section>`;
    await draw.setContent(`<style>
      body{margin:0;background:#8d8a84;height:1080px;font-family:"Bradley Hand";color:#26324d}
      main{position:absolute;inset:50px 110px;display:flex;background:#fbf9f2;box-shadow:0 12px 40px #0004;transform:rotate(${[0.6, -0.9, 1.1, -0.4, 0.9, -1.2][i]}deg)}
      section{position:relative;flex:1;padding:60px 80px;background:repeating-linear-gradient(#0000 0 68px,#e3e8ee 68px 70px)}
      section:first-child{box-shadow:inset -46px 0 44px -30px #0005} section:last-child{box-shadow:inset 46px 0 44px -30px #0005}
      h1{font-size:58px;line-height:70px;margin:0 0 70px} p{font-size:48px;line-height:70px;margin:0} i{position:absolute;bottom:24px;right:40px;font-size:34px}
      section:first-child i{right:auto;left:40px}
    </style><main>${page(lt, ll, i * 2 + 1)}${page(rt, rl, i * 2 + 2)}</main>`);
    await draw.screenshot({ path: join(dir, `p${i}.png`) });
  }
  await draw.close();
  const inputs = SPREADS.flatMap((_, i) => ["-loop", "1", "-t", String(HOLD + TURN), "-r", "30", "-i", join(dir, `p${i}.png`)]);
  let last = "0:v";
  const fades = SPREADS.slice(1).map((_, k) => {
    const out = `v${k}`;
    const f = `[${last}][${k + 1}:v]xfade=transition=smoothleft:duration=${TURN}:offset=${(k + 1) * HOLD}[${out}]`;
    last = out;
    return f;
  });
  const video = join(dir, "bread-notebook.mp4");
  // カメラの映像らしく、わずかなざらつきを足す
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", `${fades.join(";")};[${last}]noise=alls=5:allf=t,format=yuv420p[o]`, "-map", "[o]", "-c:v", "libx264", "-g", "15", "-movflags", "+faststart", video]);

  // 2. 素材に入れて、ページを拾う
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" });
  await ctx.addInitScript(() => {
    localStorage.setItem("graphium_locale", "en");
    localStorage.setItem("graphium-zoom-hint-dismissed", "1");
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
  await welcome.waitFor({ state: "visible" }).catch(() => {});
  if (await welcome.count()) await welcome.click();
  await page.waitForTimeout(1500);
  await page.getByText("Materials", { exact: true }).first().click();
  await page.getByText("Videos", { exact: true }).first().click();
  await page.waitForTimeout(800);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload", exact: true }).first().click();
  await (await chooser).setFiles(video);
  await page.locator("video").first().waitFor();
  await page.waitForTimeout(1500);
  // 取り込みの結果の窓を閉じる
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.waitForTimeout(500);
  await page.locator("video").first().click();
  await page.waitForTimeout(1500);
  await page.locator("button:has(svg.lucide-ellipsis)").last().click();
  await page.getByRole("button", { name: "Take photos from a video" }).click();
  const dialog = page.getByRole("dialog", { name: "Take photos from a video" });
  await dialog.getByRole("button", { name: "Pick up all turned pages" }).click();
  await dialog.locator("input[type=checkbox]").waitFor({ timeout: 120000 });
  await dialog.locator("input[type=checkbox]").check();
  const found = await dialog.locator("li").count();
  if (found !== SPREADS.length) throw new Error(`見開き ${SPREADS.length} のうち ${found} 枚しか拾えていない`);
  await dialog.locator("li button").first().click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1500);
  await dialog.screenshot({ path: join(OUTPUT_DIR, "photos-from-video.png") });
  console.log(`photos-from-video.png（${found} 見開き）`);
} catch (err) {
  const p = browser.contexts().at(-1)?.pages().at(-1);
  if (p) await p.screenshot({ path: join(tmpdir(), "video-photos-failed.png") }).catch(() => {});
  throw err;
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
