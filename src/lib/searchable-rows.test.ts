import { describe, expect, it } from "vitest";
import { searchableRows } from "./searchable-rows";

const rows = (text: string) => searchableRows(text, 1000).split("\n");

describe("searchableRows", () => {
  it("数値・指数表記・日時だけの行を省き、言葉のある行は数値ごと残す", () => {
    const text = "温度,抵抗\n300,1.0E-5\n2024-01-01T12:00:00Z,2\n2024/01/01 12:00,3\n試料A,230\n,,\n";
    expect(rows(text)).toEqual(["温度,抵抗", "試料A,230"]);
  });

  it("言葉が同じで数値だけ違う行は、最初の 1 行だけ残す", () => {
    expect(rows("1,OK\n2,OK\n3,NG\n4,OK\n")).toEqual(["1,OK", "3,NG"]);
  });

  it("番号の付いた名前は別の言葉として残す", () => {
    expect(rows("sample-001,5\nsample-002,5\n")).toEqual(["sample-001,5", "sample-002,5"]);
  });

  it("上限で止まる", () => {
    const text = Array.from({ length: 1000 }, (_, i) => `試料${i}`).join("\n");
    expect(searchableRows(text, 100).length).toBeLessThanOrEqual(100);
  });
});
