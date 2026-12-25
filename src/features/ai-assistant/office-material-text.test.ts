// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { extractOfficeMaterialText } from "./office-material-text";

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

const blob = (bytes: Uint8Array) => new Blob([bytes as BlobPart]);

describe("extractOfficeMaterialText", () => {
  it("中身の名前で種類を見分けて、本文を取り出す", async () => {
    const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const xlsx = zipSync({
      "xl/workbook.xml": strToU8(`<workbook ${main} xmlns:r="${rel}"><sheets><sheet name="条件" sheetId="1" r:id="r1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${main}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>試料A</t></is></c></row></sheetData></worksheet>`,
      ),
    });
    expect(await extractOfficeMaterialText(blob(xlsx))).toEqual({ ok: true, text: "--- 条件 ---\n試料A" });
    expect(await extractOfficeMaterialText(blob(zipSync({ "a.txt": strToU8("x") })))).toEqual({ ok: false, reason: "unreadable" });
  });

  it("件数の欄が偽られていても、すぐに読めないと返す", async () => {
    const t = performance.now();
    expect(await extractOfficeMaterialText(blob(zipClaimingManyEntries()))).toEqual({ ok: false, reason: "unreadable" });
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
