/**
 * マニュアル用スクリーンショット撮影（計算ブロック）
 *
 * 表と計算ブロックをエディタへ直接差し込み、英語 UI で局所クリップする。
 * スラッシュメニューからの挿入は合成キー入力では開かないので、React fiber から
 * BlockNote のエディタ実体を掴んで insertBlocks する。
 *
 * 使い方:
 *   DATA_DIR=<scratch> PORT=<api> pnpm exec tsx --env-file .env src/server/index.ts   # 別ターミナル
 *   PORT=<api> pnpm exec vite --port 5189 --strictPort                                # 別ターミナル
 *   node scripts/manual-screenshots-calc.mjs --port 5189
 *
 * オプション:
 *   --port <port>   開発サーバーのポート（既定 5189）
 *   --only <name>   出力名（拡張子なし）を指定して 1 枚だけ撮り直す
 *
 * 出力先: manual/public/screenshots/
 *
 * 罠:
 * - ウェルカムモーダル（Open Graphium）を閉じるとエディタが作り直される。
 *   エディタ実体は閉じた後に掴む（前に掴むと、画面に出ていない古い実体へ書く）
 * - 計算ブロックの式の欄は内部に値を持つ。
 *   式を変えるときはブロックごと入れ直す
 * - ? をマウスで押すとブロックが選択状態（青枠）になる。DOM の click で開く
 * - ノートは開発サーバーの保存先に書かれる。DATA_DIR は必ず隔離する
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
const onlyIdx = args.indexOf("--only");
const only = onlyIdx !== -1 ? args[onlyIdx + 1] : null;

const BASE_URL = `http://localhost:${port}/Graphium/app/`;
const VIEWPORT = { width: 1280, height: 1400 };
/** 切り抜きの外側に残す余白（CSS px） */
const PAD = 16;

/** パン生地の配合表。1 列目が行の名前になる */
const DOUGH_TABLE = [
  ["Ingredient", "Weight"],
  ["Flour", "500 g"],
  ["Water", "340 g"],
  ["Salt", "10 g"],
  ["Yeast", "5 g"],
];

/** 焼いたパンの記録。calc-table は、この表を読む計算と、その結果を描くチャートを撮る */
const BAKES_TABLE = [
  ["Bake", "Water (g)", "Flour (g)", "Baked weight (g)"],
  ["1", "325", "500", "716"],
  ["2", "340", "500", "727"],
  ["3", "355", "500", "735"],
  ["4", "370", "500", "742"],
  ["5", "385", "500", "747"],
];

/** 見出しに単位を書いた表 */
const LOAVES_TABLE = [
  ["Loaf", "Baked weight (g)", "Volume (L)"],
  ["A", "716", "2.6"],
  ["B", "727", "2.8"],
  ["C", "735", "2.9"],
];

const SHOTS = [
  {
    // 本文「The table of results」「Using the results in a chart」
    name: "calc-table",
    table: { caption: "Bakes", rows: BAKES_TABLE },
    calcName: "Baking loss",
    source: [
      'water = col("Bakes", "Water (g)")  # Water',
      'flour = col("Bakes", "Flour (g)")  # Flour',
      'baked = col("Bakes", "Baked weight (g)")  # Baked weight',
      "dough = water + flour  # Dough weight",
      "loss = (dough - baked) / dough * 100  # Loss in the oven (%)",
    ].join("\n"),
    chart: { x: "water", y: "loss" },
  },
  {
    // 本文（notes-and-editor.md「Calculation」）の冒頭。書いていないときの、数式の見た目
    name: "calc-formulas",
    calcName: "Dough for two loaves",
    source: [
      "flour = 500 g  # Flour",
      "water = 340 g  # Water",
      "salt = 9 g  # Salt",
      "hydration = water / flour * 100  # Hydration (%)",
      "dough = flour + water + salt  # Dough weight",
      "loaf = dough / 2  # One loaf",
    ].join("\n"),
  },
  {
    // 本文（notes-and-editor.md「Calculation」）の BaTiO₃ 5 g の秤量の表と同じ 5 行
    name: "calc-block",
    source: [
      "target = 5 g",
      "BaCO3 = 197.34 g/mol",
      "BaTiO3 = 233.19 g/mol",
      "mol = target / BaTiO3",
      "mol * BaCO3 to g",
    ].join("\n"),
    // 書いている行だけが式の文字になる。4 行目にカーソルを置いて見せる
    focusLine: 3,
  },
  {
    // 本文「Units in table headers」。見出しにだけ単位を書いた表から、密度を出す
    name: "calc-header-units",
    table: { caption: "Loaves", rows: LOAVES_TABLE },
    calcName: "Density of the loaves",
    source: [
      'mass = col("Loaves", "Baked weight (g)")',
      'size = col("Loaves", "Volume (L)")',
      "density = mass / size to kg/m^3  # Density",
    ].join("\n"),
  },
  {
    name: "calc-cell",
    table: { caption: "Dough", rows: DOUGH_TABLE },
    source: [
      "# Hydration and salt, from the dough table",
      'water = cell("Dough", "Water", "Weight")',
      'flour = cell("Dough", "Flour", "Weight")',
      "water / flour * 100",
      'cell("Dough", "Salt", "Weight") / flour * 100',
    ].join("\n"),
  },
  {
    name: "calc-function-list",
    source: [
      "# Dough for two loaves",
      "flour = 500 g",
      "water = flour * 0.68",
      "salt = flour * 0.02",
      "hydration = round(water / flour * 100)",
    ].join("\n"),
    openHelp: true,
  },
  {
    // 本文「Keeping definitions to reuse」。棚に 3 つ置いてから、別の計算で一覧を開く
    name: "calc-shelf",
    shelf: [
      "hydration(water, flour) = water / flour * 100  # Hydration (%)",
      "salt_ratio = 0.018  # Salt per flour",
      // 名前を持つものは、計算ブロックまるごと
      { name: "Baking loss", source: ["dough = 845 g  # Dough weight", "baked = 727 g  # Baked weight", "loss = (dough - baked) / dough * 100  # Loss in the oven (%)"].join("\n") },
    ],
    calcName: "Rye loaf",
    source: [
      "flour = 400 g  # Rye flour",
      "water = 300 g  # Water",
      "starter = 80 g  # Sourdough starter",
    ].join("\n"),
    openShelf: true,
    // 続けて、素材タブの「計算の式」（保存した式の一覧）も撮る。まるごと保存した計算を開いておく
    list: { name: "saved-formulas", open: "Baking loss" },
  },
];

const targets = only ? SHOTS.filter((s) => s.name === only) : SHOTS;
if (targets.length === 0) {
  console.error(`--only ${only} に一致するスクショがありません`);
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  // 画面の大きさで出るズームの案内（右下）を写り込ませない
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});

const page = await ctx.newPage();
// 初回は開発サーバーの変換を待つ。計算機が混んでいると 30 秒では足りない
page.setDefaultNavigationTimeout(180_000);
console.log(`dev server: ${BASE_URL}`);
await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 60000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}
// 空の段落の案内（"Enter text or type '/'…"）は撮影の邪魔なので消す
await page.addStyleTag({ content: ".bn-block-content::after, .bn-block-content[data-content-type=\"paragraph\"]:has(.ProseMirror-trailingBreak:only-child)::after, .bn-inline-content:has(> .ProseMirror-trailingBreak)::before { content: none !important; }" });

/** 本文を差し替える。表があればキャプションも付ける（cell() は表を名前で読むため） */
async function fillNote(shot) {
  await page.evaluate(({ table, source, calcName, chart, calcId }) => {
    const root = document.getElementById("root");
    const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    const stack = [root[key]];
    const seen = new Set();
    let editor = null;
    let tableStore = null;
    while (stack.length) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const props = f.memoizedProps ?? {};
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (!editor && v?._tiptapEditor && v?.schema?.blockSchema) editor = v;
      }
      // tableMeta ストアの Provider（value に setCaption と setTableColumns を持つ）
      if (!tableStore && props.value?.setCaption && props.value?.setTableColumns) tableStore = props.value;
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    if (!editor) throw new Error("editor not found");
    const cell = (t) => ({ type: "tableCell", content: t ? [{ type: "text", text: t, styles: {} }] : [], props: {} });
    const blocks = [];
    if (table) {
      blocks.push({
        type: "table",
        content: { type: "tableContent", rows: table.rows.map((r) => ({ cells: r.map(cell) })) },
      });
    }
    blocks.push({ type: "calc", id: calcId, props: { source, name: calcName, results: "", units: "header" } });
    if (chart) {
      const series = [{ sourceBlockId: calcId, xColumn: chart.x, yColumn: chart.y }];
      blocks.push({ type: "chart", props: { config: JSON.stringify({ chartType: "line", series }) } });
    }
    const old = editor.document;
    editor.insertBlocks(blocks, old[0], "before");
    // 前のショットの表・計算を消す（空の配列を渡すと BlockNote は throw する）
    const stale = old.filter((b) => b.type === "table" || b.type === "calc" || b.type === "chart");
    if (stale.length > 0) editor.removeBlocks(stale);
    if (table && tableStore) {
      const t = editor.document.find((b) => b.type === "table");
      tableStore.setCaption(t.id, table.caption);
    }
    // 差し込んだ直後は計算ブロックが選択状態（外側の枠）になる。カーソルを末尾の段落へ逃がす
    editor.setTextCursorPosition(editor.document[editor.document.length - 1], "end");
  }, { table: shot.table ?? null, source: shot.source, calcName: shot.calcName ?? "", chart: shot.chart ?? null, calcId: `shot-${shot.name}` });
  // 評価（200ms の遅延 + mathjs の初回読み込み）と表の配布を待つ
  await page.waitForTimeout(2000);
}

/**
 * 式の欄の n 行目（0 始まり）で書き始める。書いていない行は数式で描かれているので、その行を押す
 * （押すと行の終わりにカーソルが入り、その行だけ式の文字になる）。マウスで押すとブロックが
 * 選択状態になるので、押下の知らせを DOM で出す
 */
async function focusCalcLine(n) {
  await page.evaluate((i) => {
    const line = document.querySelectorAll('[data-content-type="calc"] .cm-content .cm-line')[i];
    const target = line.querySelector("[data-calc-math-line], .cm-calc-note-line");
    if (!target) throw new Error(`数式の行が見つかりません: ${i}`);
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  }, n);
  await page.waitForTimeout(400);
}

/** いくつかの要素を囲む矩形（CSS px）に余白を付ける */
async function unionBox(selectors) {
  const boxes = [];
  for (const sel of selectors) {
    const box = await page.locator(sel).first().boundingBox();
    if (box) boxes.push(box);
  }
  if (boxes.length === 0) throw new Error(`要素が見つかりません: ${selectors.join(", ")}`);
  const x0 = Math.min(...boxes.map((b) => b.x)) - PAD;
  const y0 = Math.min(...boxes.map((b) => b.y)) - PAD;
  const x1 = Math.max(...boxes.map((b) => b.x + b.width)) + PAD;
  const y1 = Math.max(...boxes.map((b) => b.y + b.height)) + PAD;
  return { x: Math.max(0, x0), y: Math.max(0, y0), width: x1 - Math.max(0, x0), height: y1 - Math.max(0, y0) };
}

/** 棚に置く: 置きたい式だけの計算ブロックを入れ、一覧の「Save」を押す（利用者と同じ入口）。文字なら 1 行、{ name, source } ならまるごと */
async function fillShelf(lines) {
  // 棚は新しいものが上に来るので、見せたい順の逆に置く
  for (const [i, item] of [...lines].reverse().entries()) {
    const whole = typeof item !== "string";
    const place = whole ? '[data-test="calc-shelf-place-block"]' : '[data-test="calc-shelf-place"]';
    // ブロックの id は撮るものの名前から作る。同じ id で入れ直すと、前のブロックが残る
    await fillNote({ name: `shelf-seed-${i}`, source: whole ? item.source : item, calcName: whole ? item.name : "" });
    // 棚のボタンは書いている間だけ出るので、先に式の欄へ入る
    await focusCalcLine(0);
    await page.waitForSelector('[data-test="calc-shelf-btn"]', { timeout: 5000 });
    await page.evaluate(() => document.querySelector('[data-test="calc-shelf-btn"]').click());
    await page.waitForSelector('[data-test="calc-shelf"]', { timeout: 5000 });
    await page.waitForTimeout(400);
    // 既に同じものが置いてあれば、置くボタンは出ない（撮り直しのとき）
    if ((await page.locator(place).count()) > 0) {
      await page.evaluate((sel) => document.querySelector(sel).click(), place);
      await page.waitForFunction((sel) => !document.querySelector(sel), place, { timeout: 5000 });
    }
    await page.evaluate(() => document.querySelector('[data-test="calc-shelf-btn"]').click());
    await page.waitForTimeout(200);
  }
}

/** 素材タブ → 「Calculation formulas」を本物のマウスで開いて撮る */
async function shootSavedFormulas({ name, open }) {
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.getByRole("tab", { name: "Materials" }).click();
  await page.getByRole("button", { name: /^Calculation formulas/ }).click();
  await page.locator('[data-testid="saved-formulas"] .katex').first().waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: open, exact: true }).click();
  await page.mouse.move(900, 700);
  await page.waitForTimeout(500);
  await page.screenshot({ path: resolve(OUTPUT_DIR, `${name}.png`) });
  console.log(`  ✓ ${name}.png`);
  await page.setViewportSize(VIEWPORT);
}

for (const shot of targets) {
  if (shot.shelf) await fillShelf(shot.shelf);
  await fillNote(shot);
  const parts = ['[data-content-type="calc"]'];
  if (shot.table) {
    // キャプション（表の名前）まで入れる。表ブロックの外側の要素に付いているので外側ごと取る
    parts.unshift('.bn-block-outer:has([data-content-type="table"])');
  }
  if (shot.chart) parts.push('[data-content-type="chart"]');
  // カーソルが空の段落に残ると "Enter text or type '/'…" が写り込むので外す
  await page.evaluate(() => (document.activeElement)?.blur?.());
  if (shot.focusLine != null) await focusCalcLine(shot.focusLine);
  if (shot.openHelp) {
    // ? は書いている間だけ出るので、先に式の欄へ入る。
    // マウスで押すとブロックが選択状態（青枠）になり、左にハンドルも出る。DOM の click で開く
    await focusCalcLine(0);
    await page.evaluate(() => document.querySelector('[data-test="calc-help-btn"]').click());
    await page.waitForTimeout(600);
    parts.push('[data-test="calc-help"]');
  }
  if (shot.openShelf) {
    await focusCalcLine(0);
    await page.evaluate(() => document.querySelector('[data-test="calc-shelf-btn"]').click());
    await page.waitForSelector('[data-test="calc-shelf"] .katex', { timeout: 5000 });
    await page.waitForTimeout(400);
    parts.push('[data-test="calc-shelf"]');
  }
  // 計算の行が全部評価済みか（? が残っていたら式か表の受け渡しがおかしい）
  const results = await page.locator('[data-content-type="calc"]').innerText();
  if ((await page.locator('[data-content-type="calc"] .cm-calc-error').count()) > 0) throw new Error(`${shot.name}: 評価できない行がある\n${results}`);
  const clip = await unionBox(parts);
  const out = resolve(OUTPUT_DIR, `${shot.name}.png`);
  await page.screenshot({ path: out, clip });
  console.log(`  ✓ ${shot.name}.png`);
  if (shot.openHelp) {
    await page.evaluate(() => document.querySelector('[data-test="calc-help-btn"]').click());
    await page.waitForTimeout(300);
  }
  if (shot.openShelf) {
    await page.evaluate(() => document.querySelector('[data-test="calc-shelf-btn"]').click());
    await page.waitForTimeout(300);
  }
  if (shot.list) await shootSavedFormulas(shot.list);
}

await ctx.close();
await browser.close();
console.log(`出力先: ${OUTPUT_DIR}`);
