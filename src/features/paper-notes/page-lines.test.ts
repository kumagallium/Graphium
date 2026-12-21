import { describe, expect, it } from "vitest";
import { carryLineBoxes, findUnread, lineAt, type LineBox } from "./page-lines";

const box = (n: number): LineBox => [0, n / 10, 0.5, 0.05];
const before = "題\n塩 [?] g\n水 170 g\n焼成";
const boxes = [box(1), box(2), box(3), box(4)];

describe("findUnread / lineAt", () => {
  it("[?] の位置を並び順に返す", () => {
    expect(findUnread("a [?] b\n[?][?]")).toEqual([2, 8, 11]);
    expect(findUnread("なし")).toEqual([]);
  });
  it("カーソルの行と、行の中での割合を返す", () => {
    expect(lineAt("ab\ncdef\n", 0)).toEqual({ index: 0, ratio: 0 });
    expect(lineAt("ab\ncdef\n", 5)).toEqual({ index: 1, ratio: 0.5 });
    expect(lineAt("ab\ncdef\n", 2)).toEqual({ index: 0, ratio: 1 });
    expect(lineAt("ab\ncdef\n", 8)).toEqual({ index: 2, ratio: 0 });
    expect(lineAt("\nab", 0)).toEqual({ index: 0, ratio: 0 });
  });
});

describe("carryLineBoxes", () => {
  it("直していなければそのまま", () => {
    expect(carryLineBoxes(before, before, boxes)).toBe(boxes);
  });
  it("行の中を直しても位置は変わらない（離れた 2 行を直したときも）", () => {
    expect(carryLineBoxes(before, "題\n塩 5 g\n水 170 g\n焼成 200 度", boxes)).toEqual(boxes);
  });
  it("足した行は null で、後ろの行の位置はずれない", () => {
    expect(carryLineBoxes(before, "題\n塩 [?] g\nメモ\n水 170 g\n焼成", boxes)).toEqual([box(1), box(2), null, box(3), box(4)]);
  });
  it("離れた行を直しながら行を足しても、元の行に付く", () => {
    expect(carryLineBoxes(before, "題 2\n塩 [?] g\nメモ\n水 170 g\n焼成 200 度", boxes)).toEqual([box(1), box(2), null, box(3), box(4)]);
  });
  it("分けた行はどちらも元の行、消した行の後ろはずれない", () => {
    expect(carryLineBoxes(before, "題\n塩\n[?] g\n水 170 g\n焼成", boxes)).toEqual([box(1), box(2), box(2), box(3), box(4)]);
    expect(carryLineBoxes(before, "題\n水 170 g\n焼成", boxes)).toEqual([box(1), box(3), box(4)]);
  });
  it("全部消しても壊れない", () => {
    expect(carryLineBoxes(before, "", boxes)).toEqual([box(1)]);
  });
});
