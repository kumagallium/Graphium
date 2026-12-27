// 見出しの level を、保存された JSON から 1〜6 の整数で読む

import { describe, expect, it } from "vitest";
import { headingLevelOf } from "./heading-level";

const heading = (level: unknown) => ({ type: "heading", props: { level } });

describe("headingLevelOf", () => {
  it("1〜6 の整数はそのまま（数字の文字列も）", () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      expect(headingLevelOf(heading(level), 2)).toBe(level);
      expect(headingLevelOf(heading(String(level)), 2)).toBe(level);
    }
  });

  it("6 より大きい数は 6", () => {
    for (const level of [7, 100, 500_000_000, 1e21, Infinity, "7"]) expect(headingLevelOf(heading(level), 2), String(level)).toBe(6);
  });

  it("無い・0 以下・整数でない・数でない値は fallback", () => {
    for (const level of [undefined, null, 0, -1, -Infinity, 1.5, NaN, "", " ", "x", true, {}, [], { toString: 1 }]) {
      expect(headingLevelOf(heading(level), 2), String(JSON.stringify(level))).toBe(2);
      expect(headingLevelOf(heading(level), 1)).toBe(1);
    }
  });

  it("props が無い・ブロックでない値でも投げない", () => {
    for (const block of [undefined, null, 5, "x", {}, { props: null }, { props: 5 }]) expect(headingLevelOf(block, 3)).toBe(3);
  });

  it("どの値でも、\"#\" を並べる回数に使える", () => {
    for (const level of [-1, 500_000_000, 1e21, Infinity, NaN, { toString: 1 }]) {
      expect(() => "#".repeat(headingLevelOf(heading(level), 2))).not.toThrow();
      expect("#".repeat(headingLevelOf(heading(level), 2)).length).toBeLessThanOrEqual(6);
    }
  });
});
