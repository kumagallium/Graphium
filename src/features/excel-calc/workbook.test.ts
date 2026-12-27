// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { readWorkbookWithFormulas } from "./workbook";
import { OfficeTooLargeError } from "../../lib/office-unzip";
import { planWorkbook } from "./plan";
import { buildCalcNoteDocument } from "./note";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const NS_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function buildXlsx(): Uint8Array {
  const workbook = `<?xml version="1.0"?><workbook ${NS} ${NS_R}><sheets><sheet name="密度" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`;
  // 見出しはふりがな付き。0 = 試料名, 1 = 重さ, 2 = 密度
  const sst = `<?xml version="1.0"?><sst ${NS}><si><t>試料名</t><rPh sb="0" eb="3"><t>シリョウメイ</t></rPh></si><si><t>重さ</t></si><si><t>密度</t></si><si><t>A</t></si><si><t>B</t></si><si><t>C</t></si></sst>`;
  // C 列は共有式（C3 が元、C4・C5 が子）。C5 は計算エラー（#DIV/0!）
  const sheet = `<?xml version="1.0"?><worksheet ${NS}><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2"/><c r="B2" t="str"><v>(g)</v></c><c r="C2" t="str"><v>(g/cm^3)</v></c></row>
<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>2.5</v></c><c r="C3"><f t="shared" ref="C3:C5" si="0">B3/2</f><v>1.25</v></c></row>
<row r="4"><c r="A4" t="s"><v>4</v></c><c r="B4"><v>3</v></c><c r="C4"><f t="shared" si="0"/><v>1.5</v></c></row>
<row r="5"><c r="A5" t="s"><v>5</v></c><c r="B5"><v>0</v></c><c r="C5" t="e"><f t="shared" si="0"/><v>#DIV/0!</v></c></row>
</sheetData><mergeCells count="1"><mergeCell ref="A1:A2"/></mergeCells></worksheet>`;
  return zipSync({
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(rels),
    "xl/sharedStrings.xml": strToU8(sst),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

describe("Excel を式つきで読む", () => {
  const { sheets } = readWorkbookWithFormulas(buildXlsx());

  it("共有式を各セルの式に戻し、エラーの値は空にする", () => {
    const s = sheets[0];
    expect(s.cells.get(4)?.get(3)).toEqual({ value: "1.5", formula: "B4/2" });
    expect(s.cells.get(5)?.get(3)).toEqual({ value: "", error: true, formula: "B5/2" });
    expect(s.merges).toEqual([{ r1: 1, c1: 1, r2: 2, c2: 1 }]);
  });

  it("ノートにすると、シートの表（名前はシート名）と式の規則が入る", () => {
    const plans = planWorkbook(sheets);
    expect(plans[0].columns.map((c) => c.name)).toEqual(["試料名", "重さ", "密度"]);
    const doc = buildCalcNoteDocument(plans, { title: "密度", sourceFileId: "f1", sourceName: "密度.xlsx", t: (k) => k, now: "2026-12-09T00:00:00.000Z" });
    const blocks = doc.pages[0].blocks as any[];
    const table = blocks.find((b) => b.type === "table");
    expect(doc.pages[0].tableMeta).toEqual({ [table.id]: { caption: "密度" } });
    expect(table.content.rows.map((r: any) => r.cells.map((c: any) => c.content[0]?.text ?? ""))).toEqual([
      ["試料名", "重さ", "密度"],
      ["A", "2.5", "1.25"],
      ["B", "3", "1.5"],
      ["C", "0", ""],
    ]);
    const code = blocks.find((b) => b.type === "codeBlock");
    expect(code.content[0].text).toContain('C "密度" (g/cm^3) = B{r}/2');
    expect(doc.sourceDocumentFileId).toBe("f1");
  });
});

describe("大きすぎる中身", () => {
  it("項目の合計が上限を超える .xlsx は展開せずに止まる", () => {
    const sheets = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8("<worksheet/>")]));
    const zip = zipSync(sheets);
    // 目次の宣言（展開後の大きさ）を 1 項目 60MB に書き換える。1 項目の上限は超えず、合計が超える
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    for (let i = 0; i + 46 <= zip.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 60 * 1024 * 1024, true);
    }
    expect(() => readWorkbookWithFormulas(zip)).toThrow(OfficeTooLargeError);
  });
});

describe("展開した共有式の合計の上限", () => {
  it("上限ちょうどまでは同じ結果で、超えたら止まる", () => {
    // 共有式の子は 2 つで、展開した式は "B4/2" と "B5/2" の 8 字
    expect(readWorkbookWithFormulas(buildXlsx(), 8)).toEqual(readWorkbookWithFormulas(buildXlsx()));
    expect(() => readWorkbookWithFormulas(buildXlsx(), 7)).toThrow(OfficeTooLargeError);
  });

  it("シートごとではなく、ブック全体で数える", () => {
    // どちらのシートも、展開した共有式は 4 字 × 2 つ = 8 字
    const files = unzipSync(buildXlsx());
    const zip = zipSync({
      ...files,
      "xl/workbook.xml": strToU8(
        `<workbook ${NS} ${NS_R}><sheets><sheet name="a" sheetId="1" r:id="rId1"/><sheet name="b" sheetId="2" r:id="rId2"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="x"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet2.xml": files["xl/worksheets/sheet1.xml"],
    });
    expect(readWorkbookWithFormulas(zip, 16).sheets.map((s) => s.cells.get(4)?.get(3)?.formula)).toEqual(["B4/2", "B4/2"]);
    expect(() => readWorkbookWithFormulas(zip, 15)).toThrow(OfficeTooLargeError);
  });

  it("長い式を多くのセルで共有する小さな .xlsx は、既定の上限で止まる", () => {
    const master = `"${"x".repeat(3_998)}"`;
    const children = Array.from({ length: 10_001 }, (_, i) => `<row><c r="A${i + 2}"><f t="shared" si="0"/></c></row>`).join("");
    const zip = zipSync({
      "xl/workbook.xml": strToU8(`<workbook ${NS} ${NS_R}><sheets><sheet name="s" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="x"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><sheetData><row><c r="A1"><f t="shared" ref="A1:A10002" si="0">${master}</f></c></row>${children}</sheetData></worksheet>`,
      ),
    });
    expect(zip.length).toBeLessThan(100_000);
    expect(() => readWorkbookWithFormulas(zip)).toThrow(OfficeTooLargeError);
  }, 60_000);
});
