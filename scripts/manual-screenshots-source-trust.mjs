/**
 * マニュアル用スクリーンショット撮影（AI の参照設定: 信頼できる / 参照しない）
 *
 * 見本の束（public/demo/bread-en.json）のノートを 3 つのフォルダに分けて種まきし、撮る。
 *   - source-trust-folder-menu.png … フォルダの右クリックのメニューと、行に付いた印
 *   - source-trust-chat-count.png  … チャットの入力欄の上に出る「外した件数」
 *
 * 使い方:
 *   node scripts/manual-screenshots-source-trust.mjs --seed <新しい DATA_DIR>
 *   PORT=<API> DATA_DIR=<同じ DATA_DIR> pnpm exec tsx --env-file .env src/server/index.ts
 *   PORT=<API> pnpm exec vite --port <Web> --strictPort
 *   node scripts/manual-screenshots-source-trust.mjs --port <Web>
 *
 * オプション: --out <dir>（既定 manual/public/screenshots）、--debug <dir>（全画面を残す）、
 *   --marked（印を付け終えた DATA_DIR で撮り直すとき）
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const FOLDERS = ["Papers", "Past records", "My trials"];

const seedDir = opt("--seed", null);
if (seedDir) {
  const root = resolve(seedDir);
  // 本物のデータには書かない
  if (root.startsWith(join(homedir(), "Documents"))) throw new Error(`本物のデータには書けません: ${root}`);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`--seed の先が空ではありません: ${root}`);
  for (const d of ["notes", "wiki", "appdata"]) mkdirSync(join(root, d), { recursive: true });
  // 本物のデータの引き継ぎを止める印。サーバーを起動する前に置く
  writeFileSync(join(root, ".legacy-migrated"), "");
  const bundle = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "../public/demo/bread-en.json"), "utf8"),
  );
  bundle.notes.forEach(({ id, doc }, i) => {
    const folder = i < 2 ? FOLDERS[0] : i < 6 ? FOLDERS[1] : FOLDERS[2];
    writeFileSync(join(root, "notes", `${id}.json`), JSON.stringify({ ...doc, noteContexts: [folder] }));
  });
  for (const { id, doc } of bundle.wiki) writeFileSync(join(root, "wiki", `${id}.json`), JSON.stringify(doc));
  console.log(`seeded: ${root}`);
  process.exit(0);
}

const port = parseInt(opt("--port", "5187"), 10);
const outDir = resolve(opt("--out", resolve(import.meta.dirname, "../manual/public/screenshots")));
const debugDir = opt("--debug", null);
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
  // モデルが 1 つも無いとチャットのタブが出ない。送信はしないので、鍵の無い仮のモデルで足りる
  localStorage.setItem(
    "graphium-llm-models",
    JSON.stringify([{ id: "demo", name: "Claude Opus", provider: "anthropic", modelId: "claude-opus-5-6", apiKey: "" }]),
  );
});
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const debug = async (name) => {
  if (debugDir) await page.screenshot({ path: join(debugDir, `${name}.png`) });
};

try {
  await page.goto(`http://localhost:${port}/Graphium/app/`, { waitUntil: "domcontentloaded", timeout: 180000 });
  const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
  await welcome.waitFor({ state: "visible", timeout: 60000 }).catch(() => {});
  if (await welcome.count()) await welcome.click();

  const row = (name) => page.getByText(name, { exact: true }).first();
  await row(FOLDERS[1]).waitFor({ state: "visible" });
  const mark = async (folder, label) => {
    await row(folder).click({ button: "right" });
    await page.getByText(label, { exact: true }).last().click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
  };
  // 同じ印をもう一度選ぶと外れるので、付いていないときだけ選ぶ
  if (!args.includes("--marked")) {
    await mark(FOLDERS[0], "Trusted");
    await mark(FOLDERS[1], "Don't reference");
  }
  await debug("marked");

  // 印が付いた行の上でメニューを開き直す
  // メニューは押した位置から下に開く。行の下の端で押すと、行に付いた印が隠れない
  const hit = await row(FOLDERS[1]).boundingBox();
  await page.mouse.click(hit.x + 40, hit.y + hit.height + 2, { button: "right" });
  const del = page.getByText("Delete folder", { exact: true }).last();
  await del.waitFor({ state: "visible" });
  await page.waitForTimeout(500);
  await debug("menu");
  const top = await row(FOLDERS[1]).boundingBox();
  const end = await del.boundingBox();
  await page.screenshot({
    path: join(outDir, "source-trust-folder-menu.png"),
    clip: { x: 0, y: Math.max(0, top.y - 74), width: Math.max(420, end.x + 220), height: end.y + end.height + 24 - Math.max(0, top.y - 74) },
  });
  await page.keyboard.press("Escape");

  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await page.waitForTimeout(1500);
  const count = page.getByText(/^Left out \d+ items/).first();
  if (!(await count.isVisible().catch(() => false))) {
    await page.getByRole("button", { name: /New chat|\+ Chat/ }).first().click();
  }
  await debug("chat");
  await count.waitFor({ state: "visible" });
  await page.waitForTimeout(800);
  await debug("chat");
  const c = await count.boundingBox();
  const input = await page.locator("textarea:visible").last().boundingBox();
  const x = Math.min(c.x, input.x) - 24;
  const y = Math.min(c.y, input.y) - 10;
  await page.screenshot({
    path: join(outDir, "source-trust-chat-count.png"),
    clip: { x, y, width: Math.max(c.x + c.width, input.x + input.width) + 96 - x, height: Math.max(c.y + c.height, input.y + input.height) + 52 - y },
  });
  console.log("saved");
} catch (e) {
  await debug("failed");
  throw e;
} finally {
  await browser.close();
}
