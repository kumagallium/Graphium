/**
 * マニュアル用スクリーンショット撮影（MCP App ブロックの「Ask AI」）
 *
 * manual/public/screenshots/note-tool-panel-ask.png の 1 枚。隔離データで起動した開発サーバーに入り、
 * `/` → 「Custom block」でブロックを置いて、サーバー chempane・道具「Draw a structure」を選ぶ。
 * 「Ask AI」に一言を入れて「Fill in the fields」を押し、埋まった欄と送る値をブロックごと局所クリップで撮る。
 * --after を付けると、そのあと「Draw」を押して、描いたブロック（見出しの下の「どの一言から埋めたか」の 1 行）も撮る。
 *
 * 使い方:
 *   DATA_DIR=<scratch> GRAPHIUM_USE_KEYCHAIN=1 PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <vite> --strictPort --host 127.0.0.1                                      # 別ターミナル
 *   node scripts/manual-screenshots-mcp-app-ask.mjs --port <vite> --model <モデル名>
 *   （DATA_DIR の models.json に、一言を送るモデルが登録されていること。uvx が PATH に無いときは UVX=<uvx のパス>）
 *
 * オプション:
 *   --port <port>      開発サーバーのポート（既定 5961）
 *   --model <name>     設定 → AI のデフォルトモデル（軽い処理の段）に入れる名前。一言はこのモデルに送る
 *   --locale <en|ja>   画面の言語（既定 en）
 *   --request <text>   一言（既定は言語に合わせた「カフェインを描いて」）
 *   --out <path>       出力先（既定 manual/public/screenshots/note-tool-panel-ask.png）
 *   --after <path>     「Draw」を押したあとのブロックの出力先（省略すると撮らない）
 *
 * 罠は manual-screenshots-mcp-app.mjs と同じ（ウェルカムモーダル・Service Worker・3001 番に繋がない）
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
const port = parseInt(opt("--port", "5961"), 10);
const model = opt("--model", "");
const locale = opt("--locale", "en") === "ja" ? "ja" : "en";
const L =
  locale === "ja"
    ? { open: "Graphium を開始", title: "ノートのタイトル", place: "カスタムブロック", tile: "つないだツール", tool: "Draw a structure", ask: "AI に頼む", fill: "入力を埋める", filled: "が埋めました", draw: "描く", request: "カフェインを描いて", note: "カフェイン" }
    : { open: "Open Graphium", title: "Note title", place: "Custom block", tile: "A connected tool", tool: "Draw a structure", ask: "Ask AI", fill: "Fill in the fields", filled: "filled in the input", draw: "Draw", request: "Draw caffeine", note: "Caffeine" };
const request = opt("--request", L.request);
const out = resolve(opt("--out", resolve(OUTPUT_DIR, "note-tool-panel-ask.png")));
const after = opt("--after", "");

const BASE_URL = `http://127.0.0.1:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 1600 };
const SETTINGS = {
  ...(model ? { model } : {}),
  mcpServers: [{ type: "stdio", id: "chempane", name: "chempane", command: process.env.UVX ?? "uvx", args: ["chempane"], enabled: true }],
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, locale: locale === "ja" ? "ja-JP" : "en-US", serviceWorkers: "block" });
await ctx.addInitScript(
  ({ settings, locale }) => {
    localStorage.setItem("graphium_locale", locale);
    localStorage.setItem("graphium-zoom-hint-dismissed", "1");
    localStorage.setItem("graphium-settings", JSON.stringify(settings));
  },
  { settings: SETTINGS, locale },
);
const page = await ctx.newPage();
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
const welcome = page.getByRole("button", { name: L.open, exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}

await page.locator(`textarea[placeholder="${L.title}"]`).first().fill(L.note);
const editor = page.locator(".bn-editor").first();
await editor.click();
await page.keyboard.type(locale === "ja" ? "/カスタム" : "/Custom");
await page.locator(".bn-suggestion-menu").first().waitFor({ state: "visible", timeout: 10000 });
await page.waitForTimeout(400);
await page.keyboard.press("Enter");
// 日本語では左ナビの「カスタムブロック」の行（棚）にも同じ文字があるので、ブロックの中に絞る
await page.locator(".bn-block-content").getByText(L.place, { exact: true }).first().waitFor({ timeout: 10000 });

const block = page.locator(".bn-block-content", { hasText: L.place }).first();
// 置いた直後は作り方を選ぶタイル。「つないだツール」を押すと設定の欄（select）が開く
await block.getByRole("button", { name: new RegExp(L.tile) }).click();
await block.locator("select").nth(0).selectOption({ label: "chempane" });
await page.getByText(L.tool).first().waitFor({ state: "attached", timeout: 180000 });
await block.locator("select").nth(1).selectOption({ label: L.tool });
const askBox = block.getByRole("textbox", { name: L.ask });
await askBox.waitFor({ timeout: 10000 });
await askBox.fill(request);
await block.getByRole("button", { name: L.fill, exact: true }).click();
await block.getByText(L.filled).waitFor({ timeout: 120000 });

const hideNoise = async () => {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("span, div")) {
      if (el.children.length === 0 && ["Unsaved", "未保存"].includes(el.textContent.trim())) el.style.visibility = "hidden";
    }
  });
  await page.mouse.move(5, VIEWPORT.height - 5);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(500);
};
const shootBlock = async (loc, path) => {
  const bb = await loc.boundingBox();
  const pad = 12;
  await page.screenshot({ path, clip: { x: Math.max(0, bb.x - pad), y: Math.max(0, bb.y - pad), width: bb.width + pad * 2, height: bb.height + pad * 2 } });
  console.log(`  ✓ ${path}`);
};
await hideNoise();
await shootBlock(block, out);

if (after) {
  await block.getByRole("button", { name: L.draw, exact: true }).click();
  const drawn = page.locator(".bn-block-content", { has: page.locator('[data-test="mcpAppAiFillNote"]') }).first();
  await drawn.waitFor({ timeout: 120000 });
  // パネルの中身（隔離した枠）が描き終わるのを待つ
  await page.waitForTimeout(6000);
  await hideNoise();
  await shootBlock(drawn, resolve(after));
}

await ctx.close();
await browser.close();
