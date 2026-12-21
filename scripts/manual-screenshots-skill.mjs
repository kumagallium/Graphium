/**
 * マニュアル用スクリーンショット撮影（スキルの「使う場面」）
 *
 * スキルの設定ダイアログを、英語 UI・パン作りの例で開いて撮る。AI は呼ばない。
 * 開発サーバーを隔離データで起動しておくこと（本番のデータに触らない）。
 *
 * 使い方:
 *   PORT=<api> node_modules/.bin/vite --port 5189 --strictPort   # 別ターミナル
 *   node scripts/manual-screenshots-skill.mjs --port 5189 [--host localhost]
 *
 * 出力先: manual/public/screenshots/skill-where-to-use.png
 *
 * 罠:
 * - ウェルカムモーダル（Open Graphium）を先に閉じないと、オーバーレイがクリックを横取りする
 * - 左ナビのボタンは role で掴めないことがあるので、文字の一致で探して DOM の click を呼ぶ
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
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 5189;
// vite を --host なしで立てると 127.0.0.1 で繋がらないことがある。そのときは --host localhost
const hostIdx = args.indexOf("--host");
const host = hostIdx !== -1 ? args[hostIdx + 1] : "127.0.0.1";

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
const page = await ctx.newPage();

/** 文字が一致するボタンを探して押す（左ナビは role で掴めないことがある） */
const clickButtonByText = (pattern) =>
  page.evaluate((src) => {
    const re = new RegExp(src);
    const btn = Array.from(document.querySelectorAll("button")).find((b) => re.test((b.textContent || "").trim()));
    if (!btn) throw new Error(`button not found: ${src}`);
    btn.click();
  }, pattern);

try {
  await page.goto(`http://${host}:${port}/Graphium/app/#notes`, { waitUntil: "domcontentloaded" });
  const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
  await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  if (await welcome.count()) await welcome.click();
  await page.waitForTimeout(800);

  await clickButtonByText("^Skill");
  await page.waitForTimeout(800);
  await clickButtonByText("^New Skill$");

  const heading = page.getByRole("heading", { name: "New Skill", exact: true });
  await heading.waitFor({ state: "visible", timeout: 10000 });
  await page.getByPlaceholder("e.g., Literature Reviewer").fill("Bakery procedure rules");
  await page.getByPlaceholder("What does this skill do? (one line)").fill("Keep oven temperature and time for every bake");
  // 初期はチャットとナレッジ。パン作りの手順のスキルなので、手順の抽出だけにする
  await page.getByLabel("Chat", { exact: true }).uncheck();
  await page.getByLabel("Knowledge", { exact: true }).uncheck();
  await page.getByLabel("Procedure extraction", { exact: true }).check();
  // 入力欄のフォーカスの輪を写さない
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(400);

  // ダイアログ本体だけを切る（背後の暗幕と一覧は写さない）
  const clip = await page.evaluate(() => {
    const h = Array.from(document.querySelectorAll("h2")).find((e) => (e.textContent || "").trim() === "New Skill");
    const box = h.closest(".max-w-md");
    const r = box.getBoundingClientRect();
    return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) };
  });
  const out = resolve(OUTPUT_DIR, "skill-where-to-use.png");
  await page.screenshot({ path: out, clip });
  console.log(`saved ${out}`);
} finally {
  await browser.close();
}
