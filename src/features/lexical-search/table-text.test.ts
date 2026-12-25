// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { delimitedSearchText, XLSX_MAX_XML_BYTES, xlsxSearchText } from "./table-text";

/** 「試料名,能力」（2 文字目が \ になる「能」を含む）の Shift_JIS */
const SJIS_HEADER = [0x8e, 0x8e, 0x97, 0xbf, 0x96, 0xbc, 0x2c, 0x94, 0x5c, 0x97, 0xcd];

describe("delimitedSearchText", () => {
  it("見出しと言葉のある行を残し、数値だけの行を省く（UTF-8・BOM 付き）", () => {
    const csv = "\ufeff温度 (K),抵抗\r\n300,1.2\r\n310,1.3\r\n試料A,1.4\r\n";
    expect(delimitedSearchText(new TextEncoder().encode(csv))).toBe("温度 (K),抵抗\n試料A,1.4");
  });

  it("Shift_JIS と UTF-16 でも文字化けしない", () => {
    expect(delimitedSearchText(new Uint8Array([...SJIS_HEADER, 0x0d, 0x0a, 0x31, 0x2c, 0x32]))).toBe("試料名,能力");
    const utf16 = [0xff, 0xfe, ...[..."試料名\t能力"].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])];
    expect(delimitedSearchText(new Uint8Array(utf16))).toBe("試料名\t能力");
  });

  it("末尾で文字が切れた Shift_JIS も、日本語として読む", () => {
    const rows = Array.from({ length: 10 }, (_, i) => [...SJIS_HEADER, 0x30 + i, 0x0a]).flat();
    expect(delimitedSearchText(new Uint8Array([...rows, 0x8e]))).toContain("試料名,能力3");
  });

  it("文字でないファイルは空", () => {
    expect(delimitedSearchText(new Uint8Array([1, 2, 0, 3]))).toBe("");
  });
});

function xlsx(sheetXml: string): Uint8Array {
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipSync({
    "xl/workbook.xml": strToU8(`<workbook ${main} xmlns:r="${rel}"><sheets><sheet name="焼成条件" sheetId="1" r:id="r1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet ${main}><sheetData>${sheetXml}</sheetData></worksheet>`),
  });
}

describe("xlsxSearchText", () => {
  const text = (ref: string, s: string) => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`;

  it("シート名とセルの言葉を取り出し、数値だけの行を省く", async () => {
    const bytes = xlsx(`<row r="1">${text("A1", "試料A")}<c r="B1"><v>230</v></c></row><row r="2"><c r="A2"><v>1</v></c></row>`);
    expect(await xlsxSearchText(bytes)).toBe("--- 焼成条件 ---\n試料A,230");
  });

  it("展開すると大きすぎるファイルは読まない", async () => {
    const bytes = xlsx(`<row r="1">${text("A1", "試料")}</row>${" ".repeat(XLSX_MAX_XML_BYTES)}`);
    expect(bytes.length).toBeLessThan(100_000);
    expect(await xlsxSearchText(bytes)).toBe("");
  });
});

/** 件数の欄だけを最大にした、項目の無い ZIP64 */
function zipClaimingManyEntries(): Uint8Array {
  const b = new Uint8Array(98);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x06064b50, true);
  v.setUint32(32, 0xffffffff, true);
  v.setUint32(56, 0x07064b50, true);
  v.setUint32(76, 0x06054b50, true);
  v.setUint16(84, 0xffff, true);
  return b;
}

describe("壊れた目次の .xlsx", () => {
  it("件数の欄が偽られていても、すぐに読むのをやめる", async () => {
    const t = performance.now();
    await expect(xlsxSearchText(zipClaimingManyEntries())).rejects.toThrow("invalid zip data");
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
