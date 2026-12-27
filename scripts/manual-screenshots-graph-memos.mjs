/**
 * マニュアル用スクリーンショット撮影（工程の図の上のメモ）
 *
 * 次の図を実アプリから撮る（パン作りの世界観・英語 UI）:
 *   connection-memo         Steps の図で線を押して開いた小窓（ステップを挟む・つなぎを外す・メモ）
 *   paper-notes-step-memos  Steps の図の箱と線にメモの印。Bake の小窓を開いたところ
 *   paper-notes-plan-memos  計画ノートの Operations の図の箱と線にメモの印。Bake の小窓を開いたところ
 *
 * ノートとメモは `--data` へ直接書く（AI は呼ばない）。前の実行の状態は消してから始めるので、
 * 必ず空の隔離データで使う。
 *
 * 使い方:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <port> --strictPort --host 127.0.0.1             # 別ターミナル
 *   node scripts/manual-screenshots-graph-memos.mjs --port <port> --data <DATA_DIR> [--only <name>] [--out <dir>]
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { resolve, dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const port = parseInt(opt("--port", "5189"), 10);
const dataDir = opt("--data", "");
const only = opt("--only", "").split(",").map((s) => s.trim()).filter(Boolean);
const OUT = resolve(opt("--out", resolve(__dirname, "../manual/public/screenshots")));
mkdirSync(OUT, { recursive: true });
if (!dataDir) {
  console.error("--data <DATA_DIR> が要ります（API が使っている隔離データ）");
  process.exit(1);
}
const BASE = `http://127.0.0.1:${port}/Graphium/app/`;
const want = (n) => only.length === 0 || only.includes(n);

// ── 見本ノート ────────────────────────────────────────────────────
const NOW = "2026-12-05T09:00:00.000Z";
const P = { backgroundColor: "default", textColor: "default", textAlignment: "left" };
const t = (text) => ({ type: "text", text, styles: {} });
const para = (id, text) => ({ id, type: "paragraph", props: P, content: [t(text)], children: [] });
const cell = (s) => ({ type: "tableCell", content: [t(s)], props: { colspan: 1, rowspan: 1, ...P } });
const table = (id, rows) => ({
  id,
  type: "table",
  props: { textColor: "default" },
  content: {
    type: "tableContent",
    columnWidths: rows[0].map(() => null),
    headerRows: 1,
    rows: rows.map((r) => ({ cells: r.map(cell) })),
  },
  children: [],
});
const step = (id, title, children) => ({
  id,
  type: "step",
  props: { textAlignment: "left", variant: "step" },
  content: [t(title)],
  children,
});
const link = (src, tgt) => ({
  id: `lnk_${src.slice(-4)}_${tgt.slice(-4)}`,
  sourceBlockId: src,
  targetBlockId: tgt,
  type: "informed_by",
  layer: "prov",
  createdBy: "human",
});
const writeNote = (id, title, page, extra = {}) =>
  writeFileSync(
    join(dataDir, "notes", `${id}.json`),
    JSON.stringify({
      version: 6,
      title,
      createdAt: NOW,
      modifiedAt: NOW,
      source: "human",
      ...extra,
      pages: [{ id: "main", title, labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    }),
  );

const uid = (group, n) => `${group}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LOAF = uid("f1000000", 1); // Mix the dough → Ferment → Cool
const BREAD = uid("f2000000", 1); // Weigh → … → Bake
const PLAN = uid("f3000000", 1); // 計画ノート
const captures = [];
const memo = (text, sourceNote, sourceEdge) =>
  captures.push({
    id: `cap_graph_${captures.length}`,
    text,
    createdAt: new Date(Date.parse("2026-12-05T12:16:00.000Z") - captures.length * 60000).toISOString(),
    sourceNote,
    ...(sourceEdge ? { sourceEdge } : {}),
  });

function seedLoaf() {
  const [mix, fer, cool] = [11, 12, 13].map((n) => uid("f1000000", n));
  const [mat, cond, made, use] = [21, 22, 23, 24].map((n) => uid("f1000000", n));
  writeNote(LOAF, "Milk loaf", {
    blocks: [
      step(mix, "Mix the dough", [
        table(mat, [["Name", "Amount"], ["Bread flour", "250 g"], ["Milk", "180 g"]]),
        table(cond, [["Time"], ["10 min"]]),
        table(made, [["Name"], ["Dough"]]),
      ]),
      step(fer, "Ferment", [table(use, [["Name", "Amount"], ["Butter", "20 g"]])]),
      step(cool, "Cool", [para(uid("f1000000", 25), "Leave until the crumb is set.")]),
    ],
    labels: { [mat]: "material", [cond]: "attribute", [made]: "output", [use]: "material" },
    provLinks: [link(fer, mix), link(cool, fer)],
  });
  memo("Cool on a rack, not in the tin.", { fileId: LOAF, title: "Milk loaf" }, {
    graph: "steps", from: fer, to: cool, fromLabel: "Ferment", toLabel: "Cool",
  });
}

const OPS = ["Weigh", "Knead", "First rise", "Divide and shape", "Second rise", "Preheat", "Bake"];
function seedBread() {
  const s = Object.fromEntries(OPS.map((n, i) => [n, uid("f2000000", 11 + i)]));
  const mat = uid("f2000000", 31);
  const cond = {
    Knead: [["Speed", "Time", "Dough temperature"], ["2", "8 min", "26 °C"]],
    "First rise": [["Temperature", "Time"], ["28 °C", "60 min"]],
    "Divide and shape": [["Pieces"], ["2"]],
    "Second rise": [["Temperature", "Time"], ["32 °C", "40 min"]],
    Preheat: [["Temperature"], ["230 °C"]],
    Bake: [["Temperature", "Time"], ["230 °C", "18 min"]],
  };
  const labels = { [mat]: "material" };
  const blocks = OPS.map((n, i) => {
    if (n === "Weigh")
      return step(s[n], n, [table(mat, [["Name", "Amount"], ["bread flour", "250 g"], ["water", "170 mL"], ["salt", "5 g"], ["dry yeast", "3 g"]])]);
    const id = uid("f2000000", 41 + i);
    labels[id] = "attribute";
    return step(s[n], n, [table(id, cond[n])]);
  });
  writeNote(BREAD, "Bread", {
    blocks,
    labels,
    provLinks: [
      link(s.Knead, s.Weigh),
      link(s["First rise"], s.Knead),
      link(s["Divide and shape"], s["First rise"]),
      link(s["Second rise"], s["Divide and shape"]),
      link(s.Bake, s["Second rise"]),
      link(s.Bake, s.Preheat),
    ],
  });
  const on = (n) => ({ fileId: BREAD, title: "Bread", blockId: s[n], blockText: n });
  const edge = (a, b) => ({ graph: "steps", from: s[a], to: s[b], fromLabel: a, toLabel: b });
  const note = { fileId: BREAD, title: "Bread" };
  memo("421 g", on("Bake"));
  memo("out at 17 min", on("Bake"));
  memo("flour 252 g", on("Weigh"));
  memo("sticky until 5 min", on("Knead"));
  memo("doubled at 50 min", on("First rise"));
  memo("door opened once", on("Preheat"));
  memo("rest 10 min", note, edge("Weigh", "Knead"));
  memo("fold once", note, edge("First rise", "Divide and shape"));
  memo("steam the oven first", note, edge("Second rise", "Bake"));
}

function seedPlan() {
  const rows = [
    ["Weigh", "scale 0.1 g", ""],
    ["Knead", "8 min", "Weigh"],
    ["First rise", "28 °C", "Knead"],
    ["Divide and shape", "2 pieces", "First rise"],
    ["Second rise", "32 °C", "Divide and shape"],
    ["Bake", "230 °C", "Second rise"],
  ];
  const tableId = uid("f3000000", 11);
  const ids = Object.fromEntries(rows.map(([n], i) => [n, uid("f3000000", 21 + i)]));
  for (const [n, c] of rows) writeNote(ids[n], n, { blocks: [para(ids[n].replace("f3", "f4"), c)] });
  const planTable = table(tableId, [["Operation", "Condition", "Planned input"], ...rows]);
  // 行の永続 ID（先頭セルの文字に付く）。線のメモはこの ID の組に付く
  planTable.content.rows.slice(1).forEach((r, i) => (r.cells[0].content[0].styles = { tableRowIdentity: `row_${i}` }));
  writeNote(
    PLAN,
    "Bread plan",
    {
      blocks: [planTable],
      tableMeta: {
        [tableId]: {
          caption: "Operations",
          columns: { Operation: ["note-link"], "Planned input": ["planned-input"] },
          noteLinks: ids,
        },
      },
    },
    { noteContexts: ["plan"] },
  );
  const on = (n) => ({ fileId: ids[n], title: n });
  memo("out at 17 min", on("Bake"));
  memo("sticky until 5 min", on("Knead"));
  memo("doubled at 50 min", on("First rise"));
  const edge = (i) => ({ graph: "plan", from: `row_${i}`, to: `row_${i + 1}`, fromLabel: rows[i][0], toLabel: rows[i + 1][0] });
  memo("rest 10 min", { fileId: PLAN, title: "Bread plan" }, edge(0));
  memo("fold once", { fileId: PLAN, title: "Bread plan" }, edge(2));
}

// ── 前の実行の状態を消して書き直す ────────────────────────────────
rmSync(join(dataDir, "notes"), { recursive: true, force: true });
for (const f of ["captures.json", "note-index.json"]) rmSync(join(dataDir, "appdata", f), { force: true });
mkdirSync(join(dataDir, "notes"), { recursive: true });
mkdirSync(join(dataDir, "appdata"), { recursive: true });
seedLoaf();
seedBread();
seedPlan();
writeFileSync(join(dataDir, "appdata", "captures.json"), JSON.stringify({ version: 1, updatedAt: NOW, captures }));

// ── ブラウザ ──────────────────────────────────────────────────────
const browser = await chromium.launch({ headless: true });

async function openNote(id, height) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height },
    deviceScaleFactor: 2,
    locale: "en-US",
    serviceWorkers: "block",
  });
  await ctx.addInitScript(() => {
    localStorage.setItem("graphium_locale", "en");
    localStorage.setItem("graphium-zoom-hint-dismissed", "1");
    localStorage.setItem("graphium:graphSelectionLearned", "1");
  });
  const page = await ctx.newPage();
  await page.goto(`${BASE}#note/${id}`, { waitUntil: "domcontentloaded" });
  const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
  await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  if (await welcome.count()) await welcome.click();
  await page.locator(".bn-editor").first().waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(1500);
  // 計画ノートは右パネルが閉じているので、Steps を押して Operations の図を出す
  const nodes = page.locator(".react-flow__node");
  if (!(await nodes.count())) await page.getByRole("button", { name: "Steps", exact: true }).last().click();
  await nodes.first().waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(2500);
  return { ctx, page };
}

/** 右パネルの図と、開いた小窓をまとめて切り抜く */
async function shoot(page, name) {
  // 右下の丸いボタンが切り抜きの角に掛かるので、撮る間だけ隠す
  await page.addStyleTag({ content: ':has(> button[aria-label="Open tools"]) { display: none !important; }' });
  const input = page.getByPlaceholder(/^Write a memo/).last();
  await input.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(500);
  const pop = await input.evaluateHandle((el) => {
    let n = el.parentElement;
    while (n && !["absolute", "fixed"].includes(getComputedStyle(n).position)) n = n.parentElement;
    return n;
  });
  const q = await pop.asElement().boundingBox();
  const pane = await page.locator(".react-flow").first().boundingBox();
  const x = Math.max(0, Math.min(pane.x, q.x) - 8);
  const right = Math.min(1240, pane.x + pane.width);
  const nodes = await page.locator(".react-flow__node").all();
  let top = q.y;
  let bottom = q.y + q.height;
  for (const n of nodes) {
    const b = await n.boundingBox();
    if (!b) continue;
    top = Math.min(top, b.y);
    bottom = Math.max(bottom, b.y + b.height);
  }
  const y = Math.max(pane.y, top - 14);
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x, y, width: right - x, height: bottom + 12 - y } });
  console.log(`  ✓ ${name}`);
}

async function shot(name, id, height, openPopover) {
  if (!want(name)) return;
  const { ctx, page } = await openNote(id, height);
  try {
    await openPopover(page);
    await shoot(page, name);
  } catch (e) {
    await page.screenshot({ path: join(OUT, `${name}.failed.png`) });
    throw e;
  } finally {
    await ctx.close();
  }
}
const nodeMark = (name) => async (page) =>
  page.locator(".react-flow__node").filter({ hasText: name }).last().locator("[data-memo-chip], button[aria-label*='memo']").first().click();

const results = await Promise.allSettled([
  shot("connection-memo", LOAF, 800, async (page) => {
    // つながりの印（件数つき）を押すと、線を押したときと同じ小窓が開く
    await page.locator(".react-flow__edgelabel-renderer button, .react-flow__edges button").first().click();
  }),
  shot("paper-notes-step-memos", BREAD, 1100, nodeMark("Bake")),
  shot("paper-notes-plan-memos", PLAN, 1100, nodeMark("Bake")),
]);
await browser.close();
const failed = results.filter((r) => r.status === "rejected");
for (const f of failed) console.error(f.reason);
if (failed.length) process.exit(1);
