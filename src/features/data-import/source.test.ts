import { describe, it, expect } from "vitest";
import { buildTableSource } from "./source";
import { detectImportOptions } from "./detect";
import { parseDelimited, splitLines } from "./parse";

const RAW = [
  "# [LOGGER SETTINGS]",
  "# Device Model: OVEN-LOG T4",
  "# Logging Interval: 1 min",
  "時刻,庫内温度,芯温",
  "09:00,230.0,24.0",
  "09:01,221.5,25.5",
].join("\n");

function importRaw(fileName = "log.dat", fileId?: string) {
  const options = detectImportOptions(splitLines(RAW));
  const parsed = parseDelimited(RAW, options);
  return buildTableSource({
    fileName,
    fileId,
    options,
    parsed,
    importedAt: "2026-08-14T00:00:00.000Z",
  });
}

describe("buildTableSource", () => {
  it("取り込み設定をそのまま来歴として残す", () => {
    expect(importRaw().options).toEqual({
      headerRow: 4,
      endRow: 6,
      delimiter: "comma",
      collapseConsecutive: false,
    });
  });

  it("前置きの測定条件を meta として残す", () => {
    expect(importRaw().meta).toEqual([
      { key: "Device Model", value: "OVEN-LOG T4" },
      { key: "Logging Interval", value: "1 min" },
    ]);
  });

  it("素材として登録済みなら fileId で元ファイルに辿れる", () => {
    expect(importRaw("log.dat", "file-1").fileId).toBe("file-1");
  });

  it("素材でなければ fileId は持たない（ファイル名だけ残る）", () => {
    const source = importRaw();
    expect(source.fileId).toBeUndefined();
    expect(source.fileName).toBe("log.dat");
  });

  it("保存した設定でパースし直すと同じ表になる（再取り込みの前提）", () => {
    const source = importRaw();
    const reparsed = parseDelimited(RAW, {
      ...source.options,
      customDelimiter: source.options.customDelimiter,
    });
    expect(reparsed.headers).toEqual(["時刻", "庫内温度", "芯温"]);
    expect(reparsed.rows).toHaveLength(2);
  });
});
