/**
 * マニュアル用スクリーンショット撮影（チャートの新機能: 誤差棒・図の型・チャットのチャートの見た目の提案）
 *
 * - chart-error-bars.png      : 表の下のチャート（誤差棒付きの折れ線）。本物のアプリで撮る
 * - chart-figure-type-row.png : 設定パネル「種類・系列」タブ先頭の Figure type の行。自分の型を 1 つ保存して選んだところ
 * - chat-chart-style-card.png : 回答の下の Chart style カード。AI は呼ばず Storybook のストーリーから撮る
 * - chat-new-chart-card.png   : 回答の下の New chart カード（チャートを足す提案）。同じく Storybook から撮る
 * - chart-curve-and-lines.png : そのカードを反映したあとのチャート（上に曲線、下に細い縦線）。本物のアプリで撮る
 * - chart-fit-and-marks.png   : 当てはめ線（式と R²）と目印（横の線・縦の帯・縦の線）を重ねた散布図。本物のアプリで撮る
 * - chart-marks-settings.png  : 設定パネル「軸」タブの末尾の Marks の一覧。同じチャートで撮る
 * - chart-box-plot.png        : 箱ひげ図（粉の種類ごと・窯 2 つを並べる。外れ値 1 つ）。本物のアプリで撮る
 * - chart-box-group.png       : 設定パネルの系列の Group の欄。同じチャートで撮る
 *
 * 使い方:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx src/server/index.ts                  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <web> --strictPort                              # 別ターミナル
 *   pnpm exec storybook dev -p <sb> --ci --no-open                                           # カードを撮るとき
 *   node scripts/manual-screenshots-chart-types.mjs --port <web> --sb <sb> [--only <file,...>]
 *
 * オプション:
 *   --port <port>   開発サーバー（Web）のポート（既定 5971）
 *   --sb <port>     Storybook のポート（既定 6011）
 *   --only <file,...> 一部だけ撮る（出力ファイル名のカンマ区切り）
 *
 * 出力先: manual/public/screenshots/
 *
 * 罠: ノートと「自分の図の型」は開発サーバーの保存先（DATA_DIR）に書かれるので、隔離したデータで動かす
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = resolve(__dirname, "../manual/public/screenshots");
mkdirSync(OUTPUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : def;
};
const port = parseInt(opt("--port", "5971"), 10);
const sbPort = parseInt(opt("--sb", "6011"), 10);
const only = opt("--only", "") ? new Set(opt("--only", "").split(",")) : null;
// --only は拡張子あり・なしのどちらでも指定できる
const want = (file) => !only || only.has(file) || only.has(file.replace(/\.png$/, ""));
const BASE_URL = `http://localhost:${port}/Graphium/app/`;
const PAD = 16;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 1000 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});

/** 開発サーバーのアプリを開き、ウェルカムモーダルを閉じる */
async function openApp(page) {
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
  await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  if (await welcome.count()) {
    await welcome.click();
    await page.waitForTimeout(1200);
  }
  // 撮る間だけ ⠿ ハンドルと "Unsaved" の文字を隠す
  await page.addStyleTag({
    content: ".bn-side-menu { display: none !important; } .bn-block-content::after { content: none !important; }",
  });
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("span,div,button")) {
      if (el.children.length === 0 && el.textContent?.trim() === "Unsaved") el.style.visibility = "hidden";
    }
  });
}

/** 表（パン生地の膨らみ）と、それを読むチャートをエディタに差し込む */
async function insertTableAndChart(page) {
  await page.evaluate(() => {
    const root = document.getElementById("root");
    const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    const stack = [root[key]];
    const seen = new Set();
    let editor = null;
    while (stack.length) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const props = f.memoizedProps ?? {};
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (!editor && v?._tiptapEditor && v?.schema?.blockSchema) editor = v;
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    if (!editor) throw new Error("editor not found");
    const cell = (t) => ({ type: "tableCell", content: [{ type: "text", text: String(t), styles: {} }], props: {} });
    const rows = [
      ["time_min", "height_mean_mm", "height_sd_mm"],
      [0, 22, 1.2],
      [30, 31, 1.6],
      [60, 44, 2.1],
      [90, 58, 2.6],
      [120, 66, 3.0],
    ];
    const config = {
      chartType: "line",
      xAxisName: "Time (min)",
      yAxisName: "Dough height (mm)",
      series: [
        {
          sourceBlockId: "bread-table",
          xColumn: "time_min",
          yColumn: "height_mean_mm",
          errorColumn: "height_sd_mm",
          label: "Mean height (error bars: SD)",
        },
      ],
    };
    const old = editor.document;
    editor.insertBlocks(
      [
        { id: "bread-table", type: "table", content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) } },
        { type: "chart", props: { config: JSON.stringify(config) } },
      ],
      old[0],
      "before",
    );
    const stale = old.filter((b) => b.type === "table" || b.type === "chart");
    if (stale.length > 0) editor.removeBlocks(stale); // 空の配列を渡すと BlockNote は throw する
  });
  await page.waitForSelector('[data-test="chart-block"] canvas, [data-test="chart-block"] svg', { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.mouse.move(5, 5);
}

/**
 * 表 2 つ（オーブンの温度の記録・蒸気を入れた時刻と量）と、New chart カード（ストーリー NewChartManual）
 * と同じ設定のチャートをエディタに差し込む。チャートの設定はカードの案と同じにしておく
 */
async function insertOvenTablesAndChart(page) {
  await page.evaluate(() => {
    const root = document.getElementById("root");
    const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    const stack = [root[key]];
    const seen = new Set();
    let editor = null;
    while (stack.length) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const props = f.memoizedProps ?? {};
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (!editor && v?._tiptapEditor && v?.schema?.blockSchema) editor = v;
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    if (!editor) throw new Error("editor not found");
    const cell = (t) => ({ type: "tableCell", content: [{ type: "text", text: String(t), styles: {} }], props: {} });
    const table = (id, rows) => ({ id, type: "table", content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) } });
    // 予熱 230 ℃ → 生地を入れて下がる → 戻る → 20 分でふたを取って 210 ℃ へ
    const temps = [230, 204, 196, 201, 208, 214, 219, 223, 226, 228, 229, 221, 214, 211, 210, 210, 209, 210, 210, 211, 210];
    const oven = [["time_min", "oven_temp_C"], ...temps.map((v, i) => [i * 2, v])];
    const steam = [
      ["time_min", "steam_ml"],
      [1, 60],
      [4, 40],
      [8, 20],
    ];
    const config = {
      chartType: "line",
      xAxisName: "Time (min)",
      panels: { rows: 2, cols: 1, joinVertical: true, joinHorizontal: false, showPanelLabels: false, labelPosition: "top-left" },
      series: [
        { sourceBlockId: "oven-table", xColumn: "time_min", yColumn: "oven_temp_C", showSymbol: false },
        { sourceBlockId: "steam-table", xColumn: "time_min", yColumn: "steam_ml", type: "bar", barWidth: "line", panelIndex: 1 },
      ],
    };
    const old = editor.document;
    editor.insertBlocks(
      [table("oven-table", oven), { type: "chart", props: { config: JSON.stringify(config) } }, table("steam-table", steam)],
      old[0],
      "before",
    );
    const stale = old.filter((b) => b.type === "table" || b.type === "chart");
    if (stale.length > 0) editor.removeBlocks(stale);
  });
  await page.waitForSelector('[data-test="chart-block"] canvas, [data-test="chart-block"] svg', { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.mouse.move(5, 5);
}

/** 発酵の記録（時間と生地の高さ）と、当てはめ線・目印つきの散布図をエディタに差し込む */
async function insertProofChart(page) {
  await page.evaluate(() => {
    const root = document.getElementById("root");
    const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    const stack = [root[key]];
    const seen = new Set();
    let editor = null;
    while (stack.length) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const props = f.memoizedProps ?? {};
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (!editor && v?._tiptapEditor && v?.schema?.blockSchema) editor = v;
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    if (!editor) throw new Error("editor not found");
    const cell = (t) => ({ type: "tableCell", content: [{ type: "text", text: String(t), styles: {} }], props: {} });
    const rows = [
      ["time_min", "height_cm"],
      [0, 3.1],
      [15, 3.9],
      [30, 4.8],
      [45, 5.5],
      [60, 6.4],
      [75, 7.1],
      [90, 8.0],
    ];
    const config = {
      chartType: "scatter",
      xAxisName: "Proof time (min)",
      yAxisName: "Dough height (cm)",
      series: [{ sourceBlockId: "proof-table", xColumn: "time_min", yColumn: "height_cm", label: "Dough height", fit: "linear" }],
      marks: [
        { kind: "y-line", value: "7.5", label: "Ready to bake" },
        { kind: "x-band", value: "40", to: "50", label: "Fold" },
        { kind: "x-line", value: "70", label: "Oven on" },
      ],
    };
    const old = editor.document;
    editor.insertBlocks(
      [
        { id: "proof-table", type: "table", content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) } },
        { type: "chart", props: { config: JSON.stringify(config) } },
      ],
      old[0],
      "before",
    );
    const stale = old.filter((b) => b.type === "table" || b.type === "chart");
    if (stale.length > 0) editor.removeBlocks(stale);
  });
  await page.waitForSelector('[data-test="chart-block"] canvas, [data-test="chart-block"] svg', { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.mouse.move(5, 5);
}

/** 箱ひげ図: 粉の種類ごとの焼き上がりの高さ。窯 A・B の 2 系列をグループで並べる */
async function insertBoxChart(page) {
  await page.evaluate(() => {
    const root = document.getElementById("root");
    const key = Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
    const stack = [root[key]];
    const seen = new Set();
    let editor = null;
    while (stack.length) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const props = f.memoizedProps ?? {};
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (!editor && v?._tiptapEditor && v?.schema?.blockSchema) editor = v;
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    if (!editor) throw new Error("editor not found");
    const cell = (t) => ({ type: "tableCell", content: [{ type: "text", text: String(t), styles: {} }], props: {} });
    const rows = [
      ["flour", "oven_a_cm", "oven_b_cm"],
      ["Bread flour", 11.8, 11.2],
      ["Bread flour", 12.4, 11.6],
      ["Bread flour", 12.1, 10.9],
      ["Bread flour", 12.9, 11.5],
      ["Bread flour", 12.2, 11.8],
      ["All-purpose", 10.6, 10.1],
      ["All-purpose", 10.9, 9.6],
      ["All-purpose", 10.2, 10.4],
      ["All-purpose", 11.3, 9.9],
      ["All-purpose", 10.8, 10.2],
      ["Whole wheat", 8.9, 8.4],
      ["Whole wheat", 9.4, 8.1],
      ["Whole wheat", 9.1, 8.7],
      ["Whole wheat", 6.2, 8.3],
      ["Whole wheat", 9.6, 7.9],
    ];
    const config = {
      chartType: "box",
      yAxisName: "Loaf height (cm)",
      series: [
        { sourceBlockId: "loaf-table", xColumn: "flour", yColumn: "oven_a_cm", label: "Oven A", groupColumn: "flour" },
        { sourceBlockId: "loaf-table", xColumn: "flour", yColumn: "oven_b_cm", label: "Oven B", groupColumn: "flour" },
      ],
    };
    const old = editor.document;
    editor.insertBlocks(
      [
        { id: "loaf-table", type: "table", content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) } },
        { type: "chart", props: { config: JSON.stringify(config) } },
      ],
      old[0],
      "before",
    );
    const stale = old.filter((b) => b.type === "table" || b.type === "chart");
    if (stale.length > 0) editor.removeBlocks(stale);
  });
  await page.waitForSelector('[data-test="chart-block"] canvas, [data-test="chart-block"] svg', { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.mouse.move(5, 5);
}

/** 要素の局所クリップを撮る */
async function shootBox(page, boxes, file, PAD = 16) {
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - PAD);
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - PAD);
  const x1 = Math.max(...boxes.map((b) => b.x + b.width)) + PAD;
  const y1 = Math.max(...boxes.map((b) => b.y + b.height)) + PAD;
  const out = resolve(OUTPUT_DIR, file);
  await page.screenshot({ path: out, clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } });
  console.log(`saved ${out}`);
}

if (want("chart-error-bars.png") || want("chart-figure-type-row.png")) {
  const page = await ctx.newPage();
  await openApp(page);
  await insertTableAndChart(page);

  if (want("chart-error-bars.png")) {
    // 図だけを切り抜く（設定ボタンの行は含めない）
    const chart = await page.locator('[data-test="chart-block"]').first().boundingBox();
    if (!chart) throw new Error("chart block not found");
    await page.evaluate(() => document.activeElement?.blur?.());
    // 設定ボタンは図に含めない（印刷でも消える UI）
    await page.addStyleTag({ content: '[data-chart-ui="true"] { visibility: hidden !important; }' });
    await shootBox(page, [chart], "chart-error-bars.png");
    await page.evaluate(() => {
      for (const s of document.querySelectorAll("style")) if (s.textContent?.includes('[data-chart-ui="true"] { visibility')) s.remove();
    });
  }

  if (want("chart-figure-type-row.png")) {
    await page.locator('[data-test="chart-block"]').first().getByRole("button", { name: "Settings", exact: true }).click();
    const panel = page.locator('[data-test="chart-settings"]');
    await panel.waitFor({ state: "visible" });
    // 今の設定を「Paper figure」として保存 → 一覧から選ぶ
    await panel.getByRole("button", { name: "More", exact: true }).click();
    await page.getByText("Save current settings as a type", { exact: true }).click();
    await panel.getByLabel("Type name").fill("Paper figure");
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    // 同じ名前の型が前の撮影で残っていたら置き換える
    const replace = panel.getByRole("button", { name: "Replace", exact: true });
    if (await replace.isVisible({ timeout: 800 }).catch(() => false)) await replace.click();
    await page.waitForTimeout(800);
    await panel.getByLabel("Figure type", { exact: true }).selectOption({ label: "Paper figure" });
    await page.waitForTimeout(500);
    await page.mouse.move(5, 5);
    const pb = await panel.boundingBox();
    const row = await panel.locator('[data-test="chart-figure-type"]').boundingBox();
    if (!pb || !row) throw new Error("panel not found");
    // パネルの上部（タイトル・タブ・Figure type の行・その下の少し）
    const bottom = row.y + row.height + 58;
    await shootBox(page, [{ x: pb.x, y: pb.y, width: pb.width, height: bottom - pb.y }], "chart-figure-type-row.png", 6);
  }
  await page.close();
}

if (want("chart-fit-and-marks.png") || want("chart-marks-settings.png")) {
  const page = await ctx.newPage();
  await openApp(page);
  await insertProofChart(page);
  const block = page.locator('[data-test="chart-block"]').first();
  // 図の下端（X 軸の名前）まで画面に入るよう、ブロックの上端を画面の上に寄せる
  await block.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(500);

  if (want("chart-fit-and-marks.png")) {
    const chart = await block.boundingBox();
    if (!chart) throw new Error("chart block not found");
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.addStyleTag({ content: '[data-chart-ui="true"] { visibility: hidden !important; }' });
    await shootBox(page, [chart], "chart-fit-and-marks.png");
    await page.evaluate(() => {
      for (const s of document.querySelectorAll("style")) if (s.textContent?.includes('[data-chart-ui="true"] { visibility')) s.remove();
    });
  }

  if (want("chart-marks-settings.png")) {
    await block.getByRole("button", { name: "Settings", exact: true }).click();
    const panel = page.locator('[data-test="chart-settings"]');
    await panel.waitFor({ state: "visible" });
    await panel.getByRole("tab", { name: "Axes", exact: true }).click();
    await page.waitForTimeout(500);
    const label = panel.getByText("Marks", { exact: true });
    await label.scrollIntoViewIfNeeded();
    const addBtn = panel.getByRole("button", { name: "Add mark", exact: true });
    await addBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.mouse.move(5, 5);
    const pb = await panel.boundingBox();
    const lb = await label.boundingBox();
    const ab = await addBtn.boundingBox();
    if (!pb || !lb || !ab) throw new Error("marks list not found");
    const top = lb.y - 6;
    await shootBox(page, [{ x: pb.x, y: top, width: pb.width, height: ab.y + ab.height + 6 - top }], "chart-marks-settings.png", 6);
  }
  await page.close();
}

if (want("chart-box-plot.png") || want("chart-box-group.png")) {
  const page = await ctx.newPage();
  await openApp(page);
  await insertBoxChart(page);
  const block = page.locator('[data-test="chart-block"]').first();
  await block.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(500);

  if (want("chart-box-plot.png")) {
    const chart = await block.boundingBox();
    if (!chart) throw new Error("chart block not found");
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.addStyleTag({ content: '[data-chart-ui="true"] { visibility: hidden !important; }' });
    await shootBox(page, [chart], "chart-box-plot.png");
    await page.evaluate(() => {
      for (const s of document.querySelectorAll("style")) if (s.textContent?.includes('[data-chart-ui="true"] { visibility')) s.remove();
    });
  }

  if (want("chart-box-group.png")) {
    await block.getByRole("button", { name: "Settings", exact: true }).click();
    const panel = page.locator('[data-test="chart-settings"]');
    await panel.waitFor({ state: "visible" });
    await page.waitForTimeout(500);
    // 1 本目の系列を開く
    await panel.getByRole("button", { name: "Series settings", exact: true }).first().click();
    await page.waitForTimeout(400);
    const label = panel.getByText("Group", { exact: true }).first();
    await label.scrollIntoViewIfNeeded();
    const hint = panel.getByText(/^Splits the values/).first();
    // 説明の下にある Y の欄まで見せる（パネルの中でスクロールさせる）
    await panel.getByText("Y", { exact: true }).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.mouse.move(5, 5);
    const pb = await panel.boundingBox();
    const lb = await label.boundingBox();
    const hb = await hint.boundingBox();
    if (!pb || !lb || !hb) throw new Error("group field not found");
    const top = lb.y - 8;
    await shootBox(page, [{ x: pb.x, y: top, width: pb.width, height: hb.y + hb.height + 8 - top }], "chart-box-group.png", 6);
  }
  await page.close();
}

if (want("chart-curve-and-lines.png")) {
  const page = await ctx.newPage();
  await openApp(page);
  await insertOvenTablesAndChart(page);
  const block = page.locator('[data-test="chart-block"]').first();
  await block.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const chart = await block.boundingBox();
  if (!chart) throw new Error("chart block not found");
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.addStyleTag({ content: '[data-chart-ui="true"] { visibility: hidden !important; }' });
  await shootBox(page, [chart], "chart-curve-and-lines.png");
  await page.close();
}

if (want("chat-new-chart-card.png")) {
  const sbCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
  await sbCtx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
  const page = await sbCtx.newPage();
  await page.goto(`http://localhost:${sbPort}/iframe.html?id=molecules-editproposalcard--new-chart-manual&viewMode=story`);
  await page.waitForSelector("text=New chart", { timeout: 60000 });
  await page.waitForTimeout(800);
  const card = await page.locator("#storybook-root > div > *").first().boundingBox();
  if (!card) throw new Error("card not found");
  await shootBox(page, [card], "chat-new-chart-card.png");
  await sbCtx.close();
}

if (want("chat-chart-style-card.png")) {
  const sbCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: "en-US" });
  await sbCtx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
  const page = await sbCtx.newPage();
  await page.goto(`http://localhost:${sbPort}/iframe.html?id=molecules-editproposalcard--chart-style-manual&viewMode=story`);
  await page.waitForSelector("text=Chart style", { timeout: 60000 });
  await page.waitForTimeout(800);
  // ストーリーは幅 420 の枠に入っている。カードそのもの（枠の中の最初の要素）を切り抜く
  const card = await page.locator("#storybook-root > div > *").first().boundingBox();
  if (!card) throw new Error("card not found");
  await shootBox(page, [card], "chat-chart-style-card.png");
  await sbCtx.close();
}

await ctx.close();
await browser.close();
