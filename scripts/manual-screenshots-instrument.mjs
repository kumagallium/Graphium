/**
 * マニュアル用スクリーンショット撮影（装置・ロボットから受け取る）
 *
 * 3 枚を撮る:
 *   - instrument-inbox     取り込みの画面の「Runs from instruments」（Storybook）
 *   - instrument-settings  設定の「Receive from instruments and robots」（Storybook）
 *   - instrument-series-note  取り込んでできたシリーズのノート（実アプリ。隔離した DATA_DIR のサーバーに実行を送って取り込む）
 *
 * 使い方（どちらも別ターミナルで起動しておく。DATA_DIR は空の隔離フォルダ）:
 *   pnpm exec storybook dev -p 6011 --ci --no-open
 *   DATA_DIR=<空のフォルダ> PORT=3981 pnpm exec tsx watch --env-file .env src/server/index.ts
 *   PORT=3981 pnpm exec vite --port 5981 --strictPort
 *   node scripts/manual-screenshots-instrument.mjs --storybook 6011 --port 5981 --api 3981 --data <同じ空のフォルダ>
 *
 * オプション:
 *   --only <name,…> 撮る図だけを指定（既定は全部）
 *   --out <dir>     出力先（既定は manual/public/screenshots）
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync, readdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const OUTPUT_DIR = resolve(arg("--out", resolve(__dirname, "../manual/public/screenshots")));
mkdirSync(OUTPUT_DIR, { recursive: true });
const only = arg("--only", "").split(",").map((x) => x.trim()).filter(Boolean);
const want = (name) => only.length === 0 || only.includes(name);
const SB = `http://localhost:${arg("--storybook", "6006")}/iframe.html`;
const APP = `http://localhost:${arg("--port", "5174")}/Graphium/app/`;
const API = `http://127.0.0.1:${arg("--api", "3002")}/api/instrument`;
/** サーバーの DATA_DIR（できたノートの id を読むのに使う。instrument-series-note だけで要る） */
const DATA_DIR = arg("--data", "");

const browser = await chromium.launch({ headless: true });
const newPage = async (height = 800) => {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height },
    deviceScaleFactor: 2,
    locale: "en-US",
    serviceWorkers: "block",
  });
  await ctx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
  return { ctx, page: await ctx.newPage() };
};
const clipOf = async (page, locator, pad = 0) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("切り抜く要素が見つかりません");
  return { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + pad * 2, height: box.height + pad * 2 };
};

// ── Storybook: 取り込みの画面の区画・設定 ──
const STORIES = [
  { name: "instrument-inbox", id: "features-instrumentruns--section-with-running", wait: "Runs from instruments" },
  { name: "instrument-settings", id: "features-instrumentruns--settings", wait: "Send to (POST)" },
];
for (const shot of STORIES) {
  if (!want(shot.name)) continue;
  const { ctx, page } = await newPage();
  await page.goto(`${SB}?id=${shot.id}&viewMode=story`);
  await page.getByText(shot.wait).first().waitFor({ state: "visible", timeout: 90000 });
  await page.waitForTimeout(800);
  const frame = page.locator("#storybook-root > div").first();
  const out = resolve(OUTPUT_DIR, `${shot.name}.png`);
  await page.screenshot({ path: out, clip: await clipOf(page, frame) });
  console.log(`saved ${out}`);
  await ctx.close();
}

// ── 実アプリ: シリーズのノート ──
if (want("instrument-series-note")) {
  if (!DATA_DIR) throw new Error("--data <サーバーの DATA_DIR> を付けてください");
  // 装置を登録し、実行を 4 件送る（1 件は失敗。結果の表つきは 1 件）
  const reg = await fetch(`${API}/devices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Deck oven" }),
  });
  if (!reg.ok) throw new Error(`装置を登録できません: ${reg.status}（同じ DATA_DIR で 2 回目なら、空のフォルダでやり直す）`);
  const { token } = await reg.json();
  const curve = "minute,oven_C,core_C\n0,230,24\n10,228,61\n20,231,84\n30,230,93\n40,229,97\n";
  const RUNS = [
    { title: "230 °C, 40 min", status: "succeeded", parameters: { temp_C: 230, time_min: 40, steam: true }, results: { table: curve } },
    { title: "240 °C, 38 min", status: "succeeded", parameters: { temp_C: 240, time_min: 38, steam: true } },
    { title: "250 °C, 35 min", status: "failed", parameters: { temp_C: 250, time_min: 35, steam: false }, results: { note: "Crust burnt" } },
    { title: "245 °C, 36 min", status: "succeeded", parameters: { temp_C: 245, time_min: 36, steam: true } },
  ];
  for (const [i, r] of RUNS.entries()) {
    const res = await fetch(`${API}/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Graphium-Instrument-Token": token },
      body: JSON.stringify({
        series: "Rye bake temperature sweep",
        idempotencyKey: `rye-${i + 1}`,
        startedAt: `2026-12-20T${String(8 + i).padStart(2, "0")}:00:00Z`,
        endedAt: `2026-12-20T${String(8 + i).padStart(2, "0")}:4${i}:00Z`,
        ...r,
      }),
    });
    if (!res.ok) throw new Error(`実行を送れません: ${res.status}`);
  }

  const { ctx, page } = await newPage(1100);
  await page.goto(APP);
  // 初回のウェルカムは、出るのを待ってから閉じる（出ない場合は進む）
  const welcome = page.getByRole("button", { name: "Open Graphium" });
  await welcome.waitFor({ state: "visible", timeout: 20000 }).then(() => welcome.click()).catch(() => {});
  const intake = page.getByRole("button", { name: /^Bring in/ }).first();
  await intake.waitFor({ state: "visible", timeout: 60000 });
  await intake.click();
  const row = page.locator('[data-testid="instrument-run-row"]').first();
  await row.waitFor({ state: "visible", timeout: 30000 });
  await row.getByRole("button", { name: "Import" }).click();
  // 取り込んでもノートは開かない（取り込みの画面に残る）。できたノートの id をデータフォルダから読んで開く
  const notesDir = resolve(DATA_DIR, "notes");
  let noteFile = "";
  for (let i = 0; i < 60 && !noteFile; i++) {
    await page.waitForTimeout(500);
    noteFile = existsSync(notesDir) ? (readdirSync(notesDir).find((f) => f.endsWith(".json")) ?? "") : "";
  }
  if (!noteFile) throw new Error("シリーズのノートができていません");
  await page.waitForTimeout(1500);
  await page.goto(`${APP}#note/${noteFile.replace(/\.json$/, "")}`);
  await page.reload();
  await page.getByText("Rye bake temperature sweep").first().waitFor({ state: "visible", timeout: 30000 });
  await page.waitForTimeout(2500);
  // 画面が狭いときに出る拡大率の案内は、図には要らないので閉じる
  const zoomTip = page.getByRole("button", { name: "Close", exact: true });
  if (await zoomTip.count()) await zoomTip.first().click();
  await page.mouse.move(1270, 790);
  await page.waitForTimeout(500);
  const out = resolve(OUTPUT_DIR, "instrument-series-note.png");
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
  await ctx.close();
}
await browser.close();
