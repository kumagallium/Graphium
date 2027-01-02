import { describe, it, expect } from "vitest";
import { matchNumericPrefix, parseNumeric } from "./chart-data";
import { strictNumeric } from "../../features/data-extract/numeric";

describe("「仮数 ×10 の累乗」の読み方", () => {
  it.each([
    ["3×10^19", 3e19],
    ["3 x 10^19", 3e19],
    ["1.5X10^(-3)", 1.5e-3],
    ["2·10^+2", 200],
    ["2*10^−2", 0.02],
    ["3✕10¹⁹", 3e19],
    ["-4 × 10⁻³", -4e-3],
    ["10^5", 1e5],
    ["10⁵", 1e5],
    ["３×１０^５ cm", 3e5],
  ])("%s", (raw, value) => {
    expect(parseNumeric(raw)).toBe(value);
  });

  it("^ も上付きも無いものは今までどおり", () => {
    expect(parseNumeric("3×1019")).toBe(3);
    expect(parseNumeric("3×10")).toBe(3);
    expect(parseNumeric("10^1.5")).toBe(10);
  });

  it("単位は数の部分全体の後ろ", () => {
    const m = matchNumericPrefix("3×10^19 cm")!;
    expect("3×10^19 cm".slice(m.length).trim()).toBe("cm");
  });

  it("絞り込みの厳しい読み方も受ける", () => {
    expect(strictNumeric("3×10^19")).toBe(3e19);
    expect(strictNumeric("10⁵ g")).toBe(1e5);
    expect(strictNumeric("3×1019")).toBeNull();
  });
});
