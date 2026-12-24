// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { isXlsxFileName, readXlsxSheets, xlsxSheetFileName } from "./xlsx-drop";

const sheetXml = (cells: string) =>
  `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`;

function book(sheets: string[]) {
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
        .map((_, i) => `<sheet name="S${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml" Type="x"/>`)
        .join("")}</Relationships>`,
    ),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s));
  });
  return zipSync(files);
}

const filled = '<row r="1"><c r="A1" t="str"><v>x</v></c><c r="B1"><v>2</v></c></row>';

describe("xlsx の取り込み", () => {
  it("中身のあるシートだけを返す", async () => {
    const sheets = await readXlsxSheets(book([filled, "", filled]));
    expect(sheets?.map((s) => s.name)).toEqual(["S1", "S3"]);
    expect(sheets?.[0].csv).toBe("x,2");
  });

  it("読めない・空のブックは null", async () => {
    expect(await readXlsxSheets(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(await readXlsxSheets(book([""]))).toBeNull();
  });

  it("拡張子と素材名", () => {
    expect(isXlsxFileName("a.XLSX")).toBe(true);
    expect(isXlsxFileName("a.xls")).toBe(false);
    expect(xlsxSheetFileName("m.xlsx", "測定")).toBe("m / 測定.csv");
  });
});
