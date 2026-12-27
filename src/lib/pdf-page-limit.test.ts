// PDF が名乗るページ数に上限を付ける

import { describe, expect, it } from "vitest";
import { boundedPdfPageCount, MAX_PDF_PAGES } from "./pdf-page-limit";

describe("boundedPdfPageCount", () => {
  it("上限までのページ数はそのまま", () => {
    for (const n of [1, 2, 300, 5_000, MAX_PDF_PAGES]) expect(boundedPdfPageCount(n)).toBe(n);
  });

  it("上限を超える名乗りは上限まで", () => {
    for (const n of [MAX_PDF_PAGES + 1, 1_000_000_000, Number.MAX_SAFE_INTEGER]) {
      expect(boundedPdfPageCount(n)).toBe(MAX_PDF_PAGES);
    }
  });

  it("整数でない・1 未満・数でない値は 0", () => {
    for (const n of [0, -1, 1.5, NaN, Infinity, -Infinity, "3", null, undefined, {}, []]) {
      expect(boundedPdfPageCount(n), String(n)).toBe(0);
    }
  });

  it("その数だけ配列を作っても投げない", () => {
    for (const n of [1_000_000_000, Number.MAX_SAFE_INTEGER, Infinity, -1]) {
      expect(() => Array.from({ length: boundedPdfPageCount(n) })).not.toThrow();
    }
  });
});
