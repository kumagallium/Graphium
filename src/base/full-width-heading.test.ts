import { describe, expect, it } from "vitest";
import { fullWidthHeadingPattern } from "./full-width-heading";

describe("全角の＃で見出しにする規則", () => {
  it("全角の印＋空白（半角・全角）に、個数どおりに当たる", () => {
    expect(fullWidthHeadingPattern(1).test("＃ ")).toBe(true);
    expect(fullWidthHeadingPattern(1).test("＃　")).toBe(true);
    expect(fullWidthHeadingPattern(2).test("＃＃　")).toBe(true);
    expect(fullWidthHeadingPattern(2).test("#＃ ")).toBe(true);
    expect(fullWidthHeadingPattern(1).test("＃＃ ")).toBe(false);
  });

  it("半角だけ・行の途中・空白の前には当たらない", () => {
    expect(fullWidthHeadingPattern(1).test("# ")).toBe(false);
    expect(fullWidthHeadingPattern(1).test("番号＃ ")).toBe(false);
    expect(fullWidthHeadingPattern(1).test("＃")).toBe(false);
  });
});
