/**
 * マニュアル用スクリーンショット撮影（素材のバージョン）
 *
 * 隔離した DATA_DIR に素材を種まきし、UI でノートに 1 版目の画像を入れてから、
 * MCP の add_material と同じ関数で 2・3 版目を足して撮る。
 *   - material-versions.png      … 素材の一覧（3 versions の印）と、開いた詳細の Versions (3)
 *   - material-newer-version.png … ノートの画像の「Newer version」の印と小窓
 *
 * 使い方（tsx で動かす。TypeScript の addMaterial を読むため）:
 *   pnpm exec tsx scripts/manual-screenshots-material-versions.mjs --seed <新しい DATA_DIR>
 *   PORT=<API> DATA_DIR=<同じ DATA_DIR> pnpm exec tsx --env-file .env src/server/index.ts
 *   PORT=<API> pnpm exec vite --port <Web> --strictPort
 *   pnpm exec tsx scripts/manual-screenshots-material-versions.mjs --port <Web> --data <同じ DATA_DIR>
 *
 * オプション:
 *   --port <port>   画面のポート（既定 5187）
 *   --data <dir>    サーバーに渡した DATA_DIR（撮影時は必須）
 *   --out <dir>     出力先ディレクトリ（既定 manual/public/screenshots）
 *   --only <name>   versions / newer の片方だけ撮る
 *   --seed <dir>    種まきだけして終わる
 *
 * 罠:
 * - 撮影はデータを変える（ノートと版が増える）。準備は DATA_DIR ごとに 1 回だけで、2 回目からは撮るだけ。
 *   準備の途中で失敗したら、種まきからやり直す
 * - 版を足せるのは add_material が置いた素材だけなので、1 版目もアップロードでなく種まきで置く
 * - 一覧の「使っているノート」を数えるため、ノートは UI で作って保存させる
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { resolve, join } from "path";
import { homedir } from "os";
import { addMaterial } from "../src/mcp/media-tools";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const port = parseInt(opt("--port", "5187"), 10);
const only = opt("--only", null);
const outDir = resolve(opt("--out", resolve(import.meta.dirname, "../manual/public/screenshots")));
const seedDir = opt("--seed", null);
const dataDir = seedDir ?? opt("--data", null);

if (!dataDir) throw new Error("--seed <DATA_DIR> か --data <DATA_DIR> を指定してください");
const root = resolve(dataDir);
// 本物のデータには書かない
if (root.startsWith(join(homedir(), "Documents"))) throw new Error(`本物のデータには書けません: ${root}`);

const STATE = join(root, "material-versions-seed.json");
const DAY = 24 * 60 * 60 * 1000;

/** パン作りのそれらしい画像を SVG で描いて PNG にする */
async function renderImages() {
  const W = 800;
  const H = 480;
  const text = (x, y, s, extra = "") =>
    `<text x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="20" fill="#4a4038" ${extra}>${s}</text>`;

  // 発酵の曲線。版が進むほど測定点と系列が増える
  const curve = (version) => {
    const px = (h) => 90 + h * 110;
    const py = (v) => 400 - (v - 1) * 190;
    const series = (pts, color) =>
      `<polyline fill="none" stroke="${color}" stroke-width="5" points="${pts.map(([h, v]) => `${px(h)},${py(v)}`).join(" ")}"/>` +
      pts.map(([h, v]) => `<circle cx="${px(h)}" cy="${py(v)}" r="7" fill="${color}"/>`).join("");
    const at24 = [[0, 1], [1, 1.12], [2, 1.35], [3, 1.62], [4, 1.85], [5, 1.96], [6, 1.9]];
    const at28 = [[0, 1], [1, 1.25], [2, 1.65], [3, 2.05], [4, 2.25], [5, 2.18], [6, 2.0]];
    let body = series(version === 1 ? at24.slice(0, 5) : at24, "#b5651d") + text(590, 60, "24 °C", 'style="fill:#b5651d"');
    if (version >= 2) body += series(at28, "#2f7d6d") + text(680, 60, "28 °C", 'style="fill:#2f7d6d"');
    if (version >= 3)
      body +=
        `<line x1="${px(0)}" x2="${px(6)}" y1="${py(2)}" y2="${py(2)}" stroke="#8a8078" stroke-width="2" stroke-dasharray="8 7"/>` +
        text(px(0) + 10, py(2) - 10, "target: doubled");
    let axes = "";
    for (let h = 0; h <= 6; h++) axes += text(px(h), 430, `${h}`, 'text-anchor="middle"');
    for (const v of [1, 1.5, 2])
      axes += `<line x1="90" x2="760" y1="${py(v)}" y2="${py(v)}" stroke="#e6ded4"/>` + text(78, py(v) + 7, `${v}×`, 'text-anchor="end"');
    return (
      `<rect width="${W}" height="${H}" fill="#fffdf9"/>` +
      axes +
      `<path d="M90 30 V400 H760" fill="none" stroke="#4a4038" stroke-width="2"/>` +
      text(90, 60, "  Dough volume", 'style="font-weight:bold"') +
      text(425, 462, "Hours", 'text-anchor="middle"') +
      body
    );
  };

  // パンの断面
  const bubbles = [
    [300, 220, 46], [505, 190, 26], [565, 305, 22], [225, 305, 19], [425, 335, 15], [385, 140, 13], [615, 235, 11],
    [355, 300, 9], [455, 260, 30], [260, 160, 10], [540, 135, 9], [180, 250, 8],
  ];
  const crumb =
    `<rect width="${W}" height="${H}" fill="#d9c7a8"/>` +
    `<ellipse cx="400" cy="250" rx="340" ry="200" fill="#7a4a24"/>` +
    `<ellipse cx="400" cy="250" rx="314" ry="174" fill="#f3e2bd"/>` +
    bubbles.map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 0.8}" fill="#d9bd85"/>`).join("");

  // オーブンの温度の記録
  const temps = [20, 120, 205, 232, 224, 236, 228, 215, 214, 212, 209];
  const oven =
    `<rect width="${W}" height="${H}" fill="#1f2428"/>` +
    [100, 170, 240, 310, 380].map((y) => `<line x1="70" x2="760" y1="${y}" y2="${y}" stroke="#3a424a"/>`).join("") +
    `<polyline fill="none" stroke="#ffb454" stroke-width="5" points="${temps.map((t, i) => `${70 + i * 69},${420 - t * 1.4}`).join(" ")}"/>` +
    text(70, 55, "Oven temperature (°C)", 'style="fill:#e8e2da"');

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const render = async (body) => {
    await page.setContent(
      `<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" style="display:block">${body}</svg></body>`,
    );
    return page.screenshot();
  };
  const images = {
    v1: await render(curve(1)),
    v2: await render(curve(2)),
    v3: await render(curve(3)),
    crumb: await render(crumb),
    oven: await render(oven),
  };
  await browser.close();
  return images;
}

/** add_material で素材を置き、追加日時を指定の日数だけ過去にする（版の行の日付を分けるため） */
async function add(bytes, name, daysAgo, revisionOf) {
  const res = await addMaterial(
    { bytes_base64: bytes.toString("base64"), name, ...(revisionOf ? { revisionOf } : {}) },
    root,
  );
  const metaPath = join(root, "media", `${res.id}.meta.json`);
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  meta.createdTime = new Date(Date.now() - daysAgo * DAY).toISOString();
  writeFileSync(metaPath, JSON.stringify(meta));
  return res.id;
}

if (seedDir) {
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`--seed の先が空ではありません: ${root}`);
  mkdirSync(join(root, "notes"), { recursive: true });
  // 本物のデータの引き継ぎを止める印。サーバーを起動する前に置く
  writeFileSync(join(root, ".legacy-migrated"), "");
  const images = await renderImages();
  const v1 = await add(images.v1, "proofing-curve.png", 9);
  await add(images.crumb, "crumb-photo.png", 7);
  await add(images.oven, "oven-log.png", 6);
  writeFileSync(
    STATE,
    JSON.stringify({ v1, v2: images.v2.toString("base64"), v3: images.v3.toString("base64") }),
  );
  console.log(`seeded: ${root}`);
  process.exit(0);
}

const state = JSON.parse(readFileSync(STATE, "utf8"));
mkdirSync(outDir, { recursive: true });
const BASE_URL = `http://localhost:${port}/Graphium/app/`;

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
});
const page = await ctx.newPage();
// 開発サーバーの初回変換は、機械が混んでいると分単位になる
page.setDefaultTimeout(180000);

const open = async () => {
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
  await welcome.waitFor({ state: "visible", timeout: 120000 }).catch(() => {});
  if (await welcome.count()) await welcome.click();
  await page.waitForTimeout(2500);
};

/** 1 版目だけがある状態でノートを作り、素材から画像を入れて保存する */
async function createNote(title, lines) {
  await page.getByRole("button", { name: "+ Note", exact: true }).click();
  await page.waitForTimeout(800);
  await page.locator('textarea[placeholder="Note title"]').first().fill(title);
  await page.locator(".bn-editor").first().click();
  for (const line of lines) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("/image");
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  if (process.env.MV_DEBUG) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: process.env.MV_DEBUG });
  }
  await page.getByText("proofing-curve.png", { exact: true }).last().click();
  await page.locator(".bn-editor img.bn-visual-media").first().waitFor({ state: "visible", timeout: 180000 });
  await page.waitForTimeout(800);
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForTimeout(3000);
}

// 準備はノートと版を作るので 1 回だけ。済んだ DATA_DIR では撮るだけにする
if (!state.prepared) {
  await open();
  await createNote("Sourdough — bake log", ["Loaf 2, baked from the same dough as the proofing test."]);
  await createNote("Sourdough — proofing test", [
    "Bulk fermentation at room temperature, 75% hydration.",
    "Volume was read off the jar every hour.",
  ]);

  // 2・3 版目を足して読み直す
  const v2 = await add(Buffer.from(state.v2, "base64"), "proofing-curve-v2.png", 4, state.v1);
  await add(Buffer.from(state.v3, "base64"), "proofing-curve-v3.png", 1, v2);
  writeFileSync(STATE, JSON.stringify({ ...state, prepared: true }));
}

if (!only || only === "newer") {
  await open();
  await page.getByRole("button", { name: /^All Notes/ }).first().click();
  await page.getByText("Sourdough — proofing test", { exact: true }).first().click();
  // 一覧からはサイドピークで開く。印はメインの編集画面にだけ出るので、全画面で開き直す
  await page.locator('[aria-label="Open in full screen"], [title="Open in full screen"], [data-tooltip="Open in full screen"]').first().click();
  if (process.env.MV_DEBUG) {
    await page.waitForTimeout(8000);
    await page.screenshot({ path: process.env.MV_DEBUG });
  }
  const chip = page.getByTestId("version-notice-chip");
  await chip.waitFor({ state: "visible", timeout: 180000 });
  await page.waitForTimeout(1500);
  await chip.click();
  const popover = page.getByTestId("version-notice-popover");
  await popover.waitFor({ state: "visible" });
  // ドラッグハンドルや印のツールチップが残らないよう、ポインタを外へ
  await page.mouse.move(1270, 790);
  await page.waitForTimeout(800);
  const img = await page.locator(".bn-editor img.bn-visual-media").first().boundingBox();
  const pop = await popover.boundingBox();
  const pad = 16;
  const x = Math.floor(Math.min(img.x, pop.x) - pad);
  // 上は本文の行が半端に切れないよう、画像のすぐ上で切る
  const y = Math.floor(img.y - 4);
  const right = Math.ceil(Math.max(img.x + img.width, pop.x + pop.width) + pad);
  const bottom = Math.ceil(Math.max(img.y + img.height, pop.y + pop.height) + pad);
  const out = join(outDir, "material-newer-version.png");
  await page.screenshot({ path: out, clip: { x, y, width: right - x, height: bottom - y } });
  console.log(`saved: ${out}`);
}

if (!only || only === "versions") {
  await open();
  await page.getByRole("tab", { name: "Materials", exact: true }).click();
  await page.getByRole("button", { name: /^Images/ }).first().click();
  if (process.env.MV_DEBUG) {
    await page.waitForTimeout(8000);
    await page.screenshot({ path: process.env.MV_DEBUG });
  }
  const badge = page.getByTestId("material-version-count");
  await badge.waitFor({ state: "visible", timeout: 180000 });
  await page.getByRole("img", { name: "proofing-curve-v3.png" }).first().click();
  const section = page.getByTestId("material-versions");
  await section.waitFor({ state: "visible", timeout: 180000 });
  // 押したカードにフォーカスが残ると削除の × が出るので外す
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(1270, 790);
  await page.waitForTimeout(1500);
  // 左ナビを除き、下は Versions の節の終わりで切る（印と 3 行が同じ 1 枚に入る）
  const box = await section.boundingBox();
  const x = 256; // 左ナビの幅
  const out = join(outDir, "material-versions.png");
  await page.screenshot({ path: out, clip: { x, y: 0, width: 1280 - x, height: Math.ceil(box.y + box.height) } });
  console.log(`saved: ${out}`);
}

await ctx.close();
await browser.close();
