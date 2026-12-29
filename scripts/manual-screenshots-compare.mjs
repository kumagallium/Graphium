/**
 * マニュアル用スクリーンショット撮影（ノートを並べて比べる）
 *
 * 英語 UI・パン作りのノート 3 件を隔離した DATA_DIR に置き、動いているアプリ（vite + API）で撮る。
 *   - 比較表と、押した値のステップが隣に開いたところ → manual/public/screenshots/compare-notes.png
 *
 * 使い方（本物の vault には触れない。DATA_DIR は使い捨ての場所にする）:
 *   node scripts/manual-screenshots-compare.mjs --seed <DATA_DIR>
 *   PORT=<api> DATA_DIR=<DATA_DIR> pnpm exec tsx src/server/index.ts
 *   PORT=<api> pnpm exec vite --port <web> --strictPort
 *   node scripts/manual-screenshots-compare.mjs --port <web> [--out <dir>]
 */
import { chromium } from "playwright";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import path from "path";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const OUT_DIR = path.resolve(opt("--out") ?? path.resolve(import.meta.dirname, "../manual/public/screenshots"));

// ── ノートを置く ──────────────────────────────────────────────
const seedDir = opt("--seed");
if (seedDir) {
  const text = (value, styles = {}) => ({ type: "text", text: value, styles });
  const table = (id, rows) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => (c ? [text(c)] : [])) })) },
    children: [],
  });
  const para = (id, content) => ({ id, type: "paragraph", props: {}, content, children: [] });
  const step = (id, title, children) => ({ id, type: "step", props: {}, content: [text(title)], children });
  const loaf = (id, title, day, { water, temp, height, score }, from) => {
    const labels = {};
    const field = (key, label, rows) => {
      labels[id + key] = label;
      return table(id + key, rows);
    };
    const blocks = [
      para(`${id}p0`, [text("Same dough, one change at a time.")]),
      step(`${id}mix`, "Mix the dough", [
        field("m1", "material", [["Material", "Amount"], ["Bread flour", "500 g"], ["Water", water], ["Salt", "10 g"]]),
        field("c1", "attribute", [["Rest"], ["30 min"]]),
        field("o1", "output", [["Output"], ["Dough"]]),
      ]),
      step(`${id}bake`, "Bake", [
        field("m2", "material", [["Material"], ["Dough"]]),
        field("t2", "tool", [["Tool"], ["Deck oven"]]),
        field("c2", "attribute", [["Temperature", "Time"], [temp, "40 min"]]),
        field("o2", "output", [["Output", "Height"], ["Loaf", height]]),
      ]),
      step(`${id}taste`, "Taste", [
        para(`${id}p3`, score ? [text("The crust was thin. "), text(`Score = ${score}`, { inlineAttribute: `ent_${id}` })] : []),
      ]),
    ];
    const iso = `${day}T09:00:00.000Z`;
    const doc = {
      version: 6,
      title,
      createdAt: iso,
      modifiedAt: iso,
      ...(from ? { derivedFromNoteId: from } : {}),
      pages: [{ id: "main", title, blocks, labels, provLinks: [], knowledgeLinks: [] }],
    };
    writeFileSync(path.join(seedDir, "notes", `${id}.json`), JSON.stringify(doc, null, 2));
  };
  mkdirSync(path.join(seedDir, "notes"), { recursive: true });
  loaf("loaf1", "Country loaf, trial 1", "2026-12-01", { water: "340 g", temp: "230 °C", height: "7.2 cm", score: "3.5" });
  loaf("loaf2", "Country loaf, trial 2", "2026-12-05", { water: "340 g", temp: "250 °C", height: "8.1 cm", score: "4.2" }, "loaf1");
  loaf("loaf3", "Country loaf, trial 3", "2026-12-09", { water: "375 g", temp: "250 °C", height: "8.8 cm", score: "" }, "loaf2");
  // 索引はアプリが初回に作る
  rmSync(path.join(seedDir, "appdata", "note-index.json"), { force: true });
  console.log(`seeded: ${seedDir}`);
  process.exit(0);
}

// ── 撮る ──────────────────────────────────────────────────────
const base = `http://localhost:${Number(opt("--port")) || 5174}/Graphium/app/`;
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "en-US",
  serviceWorkers: "block",
  viewport: { width: 1440, height: 600 },
  deviceScaleFactor: 2,
});
await context.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});
const page = await context.newPage();
await page.goto(base, { waitUntil: "domcontentloaded" });
// 初回の案内を閉じる（出ないこともある）
await page.getByRole("button", { name: /Open Graphium/ }).first().click({ timeout: 15000 }).catch(() => {});
await page.goto(`${base}#compare/loaf1/loaf2/loaf3`);
await page.reload();
const tableEl = page.getByTestId("compare-table");
await tableEl.waitFor({ timeout: 20000 });
await tableEl.locator("tbody tr").nth(1).getByText("250 °C").click();
await page.locator("[data-side-peek] [data-content-type=step]").first().waitFor();
await page.waitForTimeout(1500);
// ツールチップを出さない
await page.mouse.move(2, 598);
await page.waitForTimeout(600);
const view = await page.getByTestId("compare-notes-view").boundingBox();
mkdirSync(OUT_DIR, { recursive: true });
await page.screenshot({
  path: path.join(OUT_DIR, "compare-notes.png"),
  clip: { x: view.x, y: 0, width: 1440 - view.x, height: 600 },
});
console.log("compare-notes.png", view);
await browser.close();
