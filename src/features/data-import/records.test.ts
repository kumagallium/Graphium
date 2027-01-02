import { describe, it, expect } from "vitest";
import { lineUnitFor, linesFor, parseDelimited, splitLines, splitRecords, toRecordOptions } from "./parse";
import { buildTableSource } from "./source";
import type { DelimitedImportOptions } from "./types";
import { rowsToCsv } from "../table-meta/table-to-csv";

const base: DelimitedImportOptions = {
  headerRow: 1,
  endRow: 100,
  delimiter: "comma",
  collapseConsecutive: false,
};

const multi = 'name,memo\nA,"1 行目\n2 行目"\nB,x\n';

describe("splitRecords（セル内改行）", () => {
  it("引用の中の改行をつなぎ、行が割れない", () => {
    const parsed = parseDelimited(multi, { ...base, lineUnit: "record" });
    expect(parsed.rows).toEqual([["A", "1 行目\n2 行目"], ["B", "x"]]);
  });

  it('引用符の無い本文は splitLines と同じ', () => {
    expect(splitRecords("a,b\r\n1,2\n")).toEqual(splitLines("a,b\r\n1,2\n"));
  });

  it("閉じない引用符・閉じ引用の後ろに文字が続く引用はつながない", () => {
    for (const text of ['a,b\n1,"x\n2,y\n3,z', 'a,b\n1,"x\n2,"y",z\n3,w', 'a,b\n1,5" pipe\n2,y']) {
      expect(splitRecords(text)).toEqual(splitLines(text));
    }
  });

  it("300 行以内に閉じなければつながない", () => {
    const text = ['a,"x', ...Array.from({ length: 300 }, () => "y"), 'z"'].join("\n");
    expect(splitRecords(text)).toEqual(splitLines(text));
  });

  it("lineUnit の無い保存済みの読み方は物理行のまま", () => {
    const text = '前置き,"a\nb"\nh,v\n1,2\n3,4';
    expect(linesFor(text, { ...base, headerRow: 3, endRow: 4 })).toEqual(splitLines(text));
    expect(parseDelimited(text, { ...base, headerRow: 3, endRow: 4 }).rows).toEqual([["1", "2"]]);
  });

  it("以前の「データ表にする」で最後の行が消えた表は、レコードで読み直す", () => {
    const csv = rowsToCsv(["name", "memo"], [["A", "p\nq"], ["B", "x"]]);
    const parsed = parseDelimited(`${csv}\n`, { ...base, endRow: 3 });
    expect(parsed.rows).toEqual([["A", "p\nq"], ["B", "x"]]);
  });

  it("新しく取り込むときは、行数が違う本文にだけ lineUnit を付ける", () => {
    expect(lineUnitFor(multi)).toBe("record");
    expect(lineUnitFor('a,b\n"1,5",2')).toBeUndefined();
  });

  it("開き直しでは物理行の指定をレコードの番号に直す", () => {
    const text = 'x,"a\nb"\nh,v\n1,"c\nd"\n3,4\nfooter';
    expect(toRecordOptions(text, { ...base, headerRow: 3, endRow: 6 })).toMatchObject({
      headerRow: 2,
      endRow: 4,
      lineUnit: "record",
    });
    const plain = { ...base, headerRow: 1, endRow: 2 };
    expect(toRecordOptions("a,b\n1,2", plain)).toBe(plain);
  });

  it("取り込みの記録に lineUnit が残る", () => {
    const options = { ...base, lineUnit: "record" as const };
    const source = buildTableSource({ fileName: "a.csv", options, parsed: parseDelimited(multi, options) });
    expect(source.options.lineUnit).toBe("record");
  });
});
