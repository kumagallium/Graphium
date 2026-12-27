/**
 * マニュアル用スクリーンショット撮影（Python ブロックの「AI に頼む」の札）
 *
 * manual/public/screenshots/note-python-ask-ai.png を出す。札を開いて、一緒に送るものを見せた入力欄だけを撮る。
 * AI は呼ばない（モデルの一覧だけ見せかけの応答を返し、送信はしない）。
 *
 * 使い方（隔離データの開発サーバーを先に起動しておく。前提と罠は manual-screenshots-python.mjs と同じ）:
 *   node scripts/manual-screenshots-python-ask.mjs --port <vite>
 */
import { chromium } from "playwright";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../manual/public/screenshots/note-python-ask-ai.png");
const i = process.argv.indexOf("--port");
const port = i !== -1 ? process.argv[i + 1] : "5961";
const CODE = `hours = [0, 1, 2, 3, 4]
height = [4.0, 5.2, 6.6, 8.3, 9.2]
plt.plot(hours, height, marker="o")
plt.xlabel("proofing time (h)")
plt.ylabel("dough height (cm)")`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" });
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const models = [{ name: "demo", provider: "openai-compatible", modelId: "demo", id: "demo", createdAt: "2026-01-01T00:00:00Z" }];
await page.route("**/api/models*", (r) => (r.request().method() === "GET" ? r.fulfill({ json: { models } }) : r.continue()));
await page.goto(`http://localhost:${port}/Graphium/app/`, { waitUntil: "domcontentloaded" });
const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ timeout: 15000 }).catch(() => {});
if (await welcome.count()) await welcome.click();

const editor = page.locator(".bn-editor").first();
await editor.click();
await page.keyboard.type("Dough height after each hour of proofing");
await page.keyboard.press("Enter");
for (let n = 0; n < 4; n++) {
  await page.keyboard.type("/Python");
  if (await page.locator(".bn-suggestion-menu").first().waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
  for (let k = 0; k < 8; k++) await page.keyboard.press("Backspace");
  await page.locator(".bn-editor .bn-block-outer").last().click();
}
await page.waitForTimeout(400);
await page.keyboard.press("Enter");
const block = page.locator('[data-test="python-block"]').first();
await block.waitFor();
await page.waitForTimeout(900); // 置いた直後は、ブロックの入力欄へカーソルが戻る
await block.locator("textarea").fill(CODE);
await block.locator('[data-test="python-ask-ai"]').click();
const chip = page.locator('[data-test="python-ask-chip"]');
await chip.locator("button").first().click();
await page.mouse.move(200, 880);
await page.waitForTimeout(500);
const top = await chip.boundingBox();
const box = await page.getByPlaceholder(/What should change/).boundingBox();
await page.screenshot({ path: out, clip: { x: top.x - 12, y: top.y - 12, width: Math.max(top.width, box.width) + 24, height: box.y + box.height - top.y + 24 } });
console.log(out);
await browser.close();
