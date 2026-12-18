/**
 * マニュアル用スクリーンショット撮影（Excel の計算をノートにする）
 *
 * manual/public/screenshots/excel-calc-note.png を出す。作り物の Excel（パンの試作、2 シート）を
 * その場で組み立てて取り込み、「Turn the calculations into a note」で作ったノートを撮る。
 * 前の行を読む列を 1 つ入れてあり、自動で移せない列がどう出るかも写る。AI は呼ばない。
 *
 * 使い方（API は隔離 DATA_DIR で。空のデータから始めること）:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx src/server/index.ts         # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <vite> --strictPort                    # 別ターミナル
 *   node scripts/manual-screenshots-excel-calc.mjs --port <vite> [--debug <dir>]
 */
import { chromium } from "playwright";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { strToU8, zipSync } from "fflate";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const port = parseInt(opt("--port", "5961"), 10);
const debugDir = opt("--debug", "");
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../manual/public/screenshots/excel-calc-note.png");

// 値は作り物。{ f, v } は式と、Excel が保存する計算済みの値
const dough = [["T1", 500, 325, 10], ["T2", 500, 350, 10], ["T3", 500, 375, 10], ["T4", 480, 360, 9.6]];
const loaf = [["T1", 735, 9.8, 10.1, 9.9], ["T2", 752, 10.6, 10.9, 10.7], ["T3", 768, 11.2, 11.5, 11.1], ["T4", 734, 10.9, 11, 11.4]];
const hydration = (d) => (d[2] / d[1]) * 100;
const weight = (d) => d[1] + d[2] + d[3];
const sheets = [
  ["Dough", [
    ["Trial", "Flour (g)", "Water (g)", "Salt (g)", "Hydration (%)", "Dough weight (g)", "Change from last trial (%)"],
    ...dough.map((d, i) => {
      const r = i + 2;
      return [...d, { f: `C${r}/B${r}*100`, v: hydration(d) }, { f: `SUM(B${r}:D${r})`, v: weight(d) },
        i === 0 ? null : { f: `E${r}-E${r - 1}`, v: hydration(d) - hydration(dough[i - 1]) }];
    }),
  ]],
  ["Loaf", [
    ["Trial", "Loaf weight (g)", "Height 1 (cm)", "Height 2 (cm)", "Height 3 (cm)", "Mean height (cm)", "Bake loss (%)"],
    ...loaf.map((l, i) => {
      const r = i + 2;
      const w = weight(dough[i]);
      return [...l, { f: `AVERAGE(C${r}:E${r})`, v: (l[2] + l[3] + l[4]) / 3 }, { f: `(Dough!F${r}-B${r})/Dough!F${r}*100`, v: ((w - l[1]) / w) * 100 }];
    }),
  ]],
];

function buildXlsx() {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const cell = (v, ref) => {
    if (v === null) return "";
    if (typeof v === "string") return `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
    return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}"><f>${v.f}</f><v>${v.v}</v></c>`;
  };
  const files = {
    "[Content_Types].xml": `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets.map(([n], i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
  };
  sheets.forEach(([, rows], i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `${head}<worksheet xmlns="${main}"><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, `${"ABCDEFG"[c]}${r + 1}`)).join("")}</row>`).join("")}</sheetData></worksheet>`;
  });
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 2200, height: 1700 }, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" });
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});
const page = await ctx.newPage();
const shot = async (name) => {
  if (debugDir) await page.screenshot({ path: resolve(debugDir, `${name}.png`) });
};
await page.goto(`http://localhost:${port}/Graphium/app/`, { waitUntil: "domcontentloaded" });
const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ timeout: 30000 }).catch(() => {});
if (await welcome.count()) await welcome.click();
await page.waitForTimeout(1200);

await page.getByRole("tab", { name: "Materials", exact: true }).click();
await page.getByText("Documents", { exact: true }).first().click();
await page.waitForTimeout(800);
await page.getByRole("button", { name: "Bring in", exact: true }).first().click();
await page.waitForTimeout(800);
await page.locator('input[type=file][accept*=".xlsx"]').first().setInputFiles({
  name: "Bread trials.xlsx",
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer: buildXlsx(),
});
await page.getByText("Brought in", { exact: true }).waitFor({ timeout: 30000 });
await page.getByRole("button", { name: "Close", exact: true }).last().click();
await page.getByText("Bread trials.xlsx", { exact: true }).first().click();
await page.waitForTimeout(1500);
await shot("peek");
await page.getByRole("button", { name: "Menu", exact: true }).last().click();
await page.waitForTimeout(400);
await shot("menu");
await page.getByText("Turn the calculations into a note", { exact: true }).click();
await page.getByText("Excel formulas (as imported)", { exact: true }).first().waitFor({ timeout: 30000 });
await page.waitForTimeout(3000);
await shot("note");
const editor = page.locator(".bn-editor").first();
if (debugDir) console.log(await editor.innerText());

// 計算の列まで写るよう、ノートを全幅にする
await page.getByRole("button", { name: "Menu", exact: true }).last().click();
await page.getByText("Full width", { exact: true }).click();
await page.keyboard.press("Escape");
await page.waitForTimeout(1000);
await shot("wide");

await page.mouse.move(5, 1690);
await page.evaluate(() => document.activeElement?.blur());
// 結果の表が出るまで待つ（初回は計算の部品の読み込みがあり、それまで「Calculating…」と出る）
await editor.locator("[data-calc-table] td").first().waitFor({ timeout: 30000 });
await page.waitForTimeout(500);

// 見出し「Excel calculations」から計算ブロックの下までと、その上の表を 1 枚に収める
const table = editor.locator("table").first();
const first = await table.boundingBox();
const calc = await editor.locator('[data-content-type="calc"]').first().boundingBox();
const body = await editor.boundingBox();
if (!first || !calc || !body) throw new Error("表か計算ブロックが見つからない");
const top = Math.max(0, first.y - 44);
// caret は隠さない。既定の「隠す」は編集欄の style を書き換えるので、エディタが計算ブロックを作り直し、
// 「Calculating…」に戻った瞬間が写る（フォーカスは外してあるので、カーソルは写らない）
await page.screenshot({ path: OUT, caret: "initial", clip: { x: body.x, y: top, width: Math.max(first.x + first.width, calc.x + calc.width) + 16 - body.x, height: calc.y + calc.height + 12 - top } });
console.log(`  ✓ ${OUT}`);
await browser.close();
