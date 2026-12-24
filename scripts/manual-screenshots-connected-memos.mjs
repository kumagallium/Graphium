/**
 * マニュアルの図 `connected-memos.png`（つなげたメモの一覧。英語 UI・見本はパン作り）を撮る。
 *
 * 使い方（API とフロントは別々に起動し、PORT は両方に渡す）:
 *   node scripts/manual-screenshots-connected-memos.mjs --seed <空の DATA_DIR>   # 見本を書き出す（サーバー起動前）
 *   DATA_DIR=<DATA_DIR> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts
 *   PORT=<api> node_modules/.bin/vite --port <port> --strictPort --host 127.0.0.1
 *   node scripts/manual-screenshots-connected-memos.mjs --port <port>
 *
 * --seed は、メモが既にある場所には書かない（実データを上書きしないため）。
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};

const MEMOS = [
  ["cap_1", "Dough that is mixed too long never comes back. Too little can always be fixed.", "2026-12-20T09:00:00.000Z", ["convinced", "spark"]],
  ["cap_2", "Salt can be added but not taken out. Get there from the low side.", "2026-12-12T09:00:00.000Z", ["spark"]],
  ["cap_3", "The oven overshoots by 10 degrees, so I set it lower and wait.", "2026-12-08T09:00:00.000Z", ["convinced"]],
  ["cap_4", "Holding back 5% of the water made the dough easier to judge.", "2026-12-04T09:00:00.000Z", []],
  ["cap_5", "Warm proofing is faster, but the flavor is weaker.", "2026-12-18T09:00:00.000Z", ["convinced"]],
  ["cap_6", "Books I skimmed I can summarize. Only the slow ones changed how I think.", "2026-11-30T09:00:00.000Z", ["convinced", "spark"]],
];
const LINKS = [
  ["cap_1", "cap_2", "Start low when you can only add", "2026-12-21T09:03:00.000Z"],
  ["cap_1", "cap_3", "", "2026-12-21T09:02:00.000Z"],
  ["cap_1", "cap_4", "Leave room to correct", "2026-12-21T09:01:00.000Z"],
  ["cap_5", "cap_6", "What speed costs", "2026-12-20T09:00:00.000Z"],
];

const seedDir = arg("--seed");
if (seedDir) {
  const dir = join(seedDir, "appdata");
  if (existsSync(join(dir, "captures.json"))) throw new Error(`既にメモがあります: ${dir}`);
  mkdirSync(dir, { recursive: true });
  const updatedAt = "2026-12-21T09:03:00.000Z";
  const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
  write("captures.json", { version: 1, updatedAt, captures: MEMOS.map(([id, text, createdAt]) => ({ id, text, createdAt })) });
  write("reactions.json", {
    version: 1,
    updatedAt,
    reactions: Object.fromEntries(
      MEMOS.filter((m) => m[3].length).map(([id, , at, kinds]) => [`memo:${id}`, Object.fromEntries(kinds.map((k) => [k, { at, via: "list" }]))]),
    ),
    log: [],
  });
  write("memo-connections.json", {
    version: 1,
    updatedAt,
    connections: Object.fromEntries(LINKS.map(([a, b, note, at]) => [`${a}|${b}`, { a, b, at, via: "list", ...(note ? { note } : {}) }])),
    dismissed: {},
    log: [],
  });
  console.log(`見本を書き出しました: ${dir}`);
  process.exit(0);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" });
await ctx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${arg("--port")}/Graphium/`);
const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
if (await welcome.count()) await welcome.click();
await page.getByText("Connected memos", { exact: true }).first().click({ timeout: 40000 });
await page.waitForSelector("section [role=group]");
await page.mouse.move(2, 2);
await page.waitForTimeout(600);
const boxes = await page.locator("section:has([role=group])").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
const x = Math.min(...boxes.map((b) => b.left)) - 16;
const y = Math.min(...boxes.map((b) => b.top)) - 16;
const right = Math.max(...boxes.map((b) => b.right)) + 16;
const bottom = Math.max(...boxes.map((b) => b.bottom)) + 16;
await page.screenshot({ path: "manual/public/screenshots/connected-memos.png", clip: { x, y, width: right - x, height: bottom - y } });
await browser.close();
