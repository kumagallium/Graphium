/**
 * マニュアル用スクリーンショット撮影（取り込みの受け皿と「Brought in」レポート）
 *
 * Storybook の IntakeModal（Idle / Done）を英語で開き、ダイアログだけを切り抜く。
 * レポートの数字は Storybook のチャンネルで state を差し替える（Done の既定は 38 件で大きすぎるため）。
 *
 * 使い方:
 *   pnpm exec storybook dev -p 6013 --ci --no-open   # 別ターミナルで起動
 *   node scripts/manual-screenshots-intake.mjs --port 6013
 *
 * オプション:
 *   --port <port>   Storybook のポート（既定 6006）
 *   --only <name,…> 撮る図だけを指定（既定は全部）
 *
 * 出力先: manual/public/screenshots/ の intake-receptacle / intake-report / intake-report-single /
 *         intake-conversations / intake-conversations-report / conversation-material（いずれも .png）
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
const port = portIdx !== -1 ? parseInt(args[portIdx + 1], 10) : 6006;
const onlyIdx = args.indexOf("--only");
const only = onlyIdx !== -1 ? args[onlyIdx + 1].split(",").map((x) => x.trim()).filter(Boolean) : [];
const SB = `http://localhost:${port}/iframe.html`;

const SHOTS = [
  // タブ（Files / AI conversations）が付いたファイル側
  { name: "intake-receptacle", id: "features-intake-intakemodal--files-with-tabs", wait: "Drag and drop files or folders here" },
  // 作業フォルダを 2 つ選んだ状態
  { name: "intake-conversations", id: "features-intake-intakemodal--conversation-ready-selected", wait: "bakery-notes" },
  // 取り込んだあとの数（新しく 21・続き 3・変わらず 8・失敗 0）
  { name: "intake-conversations-report", id: "features-intake-intakemodal--conversation-done", wait: "Conversations brought in" },
  // 取り込んだ会話を開いた画面（モーダルではなくストーリーの箱を切り抜く）
  { name: "conversation-material", id: "features-intake-conversation-preview--english", wait: "I want it mild", box: "div.rounded-xl.border.bg-background" },
  {
    name: "intake-report",
    id: "features-intake-intakemodal--done",
    // ノート 2・素材 2・リンク 1・フォルダ 3・失敗 0。複数件かつ AI 利用可で「Add all to knowledge」が主ボタンになる
    state: {
      kind: "done", notes: 2, notesExisting: 0, materials: 2, linksResolved: 1, linksUnresolved: 0,
      failed: [], skipped: 0, skippedByExt: {}, folders: 3, materialsExisting: 0,
      createdNoteIds: ["note-1", "note-2"], mediaFileIds: ["file-1", "file-2"],
      ocrPending: 0, officeDerived: 0, officeSkipped: 0, aiAvailable: true,
    },
    wait: "Add all to knowledge",
  },
  {
    name: "intake-report-single",
    id: "features-intake-intakemodal--done-single-pdf",
    // PDF 1 本。主ボタンが「Open」、続いて「Add to knowledge」「Ask AI」
    state: {
      kind: "done", notes: 0, notesExisting: 0, materials: 1, linksResolved: 0, linksUnresolved: 0,
      failed: [], skipped: 0, skippedByExt: {}, folders: 0, materialsExisting: 0,
      createdNoteIds: [], mediaFileIds: ["file-1"],
      ocrPending: 0, officeDerived: 0, officeSkipped: 0, aiAvailable: true,
    },
    wait: "Add to knowledge",
  },
];

const browser = await chromium.launch({ headless: true });
for (const shot of SHOTS) {
  if (only.length && !only.includes(shot.name)) continue;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: "en-US" });
  await ctx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
  const page = await ctx.newPage();
  await page.goto(`${SB}?id=${shot.id}&viewMode=story`);
  await page.getByText("Close").or(page.getByText(shot.wait)).first().waitFor({ state: "visible", timeout: 60000 });
  if (shot.state) {
    // URL の args は入れ子の数値を拾わないので、ページ内からチャンネルで state ごと差し替える
    await page.evaluate(({ id, state }) => {
      window.__STORYBOOK_ADDONS_CHANNEL__.emit("updateStoryArgs", { storyId: id, updatedArgs: { state } });
    }, { id: shot.id, state: shot.state });
  }
  await page.getByText(shot.wait).first().waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(1000);
  const dialog = shot.box ? page.locator(shot.box).first() : page.locator('div.fixed div.rounded-xl.shadow-lg').first();
  const out = resolve(OUTPUT_DIR, `${shot.name}.png`);
  // 出現のアニメーションが続くと locator.screenshot が安定待ちで落ちるので、箱を測って切り抜く
  await page.waitForTimeout(800);
  const box = await dialog.boundingBox();
  if (!box) throw new Error("ダイアログが見つかりません");
  await page.screenshot({ path: out, clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
  console.log(`saved ${out}`);
  await ctx.close();
}
await browser.close();
