import { describe, it, expect } from "vitest";
import type { PaperPlaceLine } from "./outline";
import type { PaperRecord } from "./types";
import { setCell, setText, setPlace, exclude, restore, canApply, toInsertItems, unresolvedCount, hasNumber } from "./review-state";

const rec = (id: string, over: Partial<PaperRecord> = {}): PaperRecord => ({
  id,
  read: `read-${id}`,
  text: `text-${id}`,
  initialText: `text-${id}`,
  step: 1,
  place: 2,
  cell: null,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});
// 並びは 3 行（place は 0〜3 が範囲内）
const outline: PaperPlaceLine[] = [
  { kind: "stepStart", step: 1, text: "計量", blockId: "s1" },
  { kind: "block", step: 1, text: "粉", blockId: "a" },
  { kind: "stepEnd", step: 1, blockId: "s1" },
];

describe("review-state", () => {
  it("setText / setPlace は対象の行だけ変える", () => {
    const rs = [rec("a"), rec("b")];
    const out = setPlace(setText(rs, "a", "直した"), "b", 3);
    expect(out[0].text).toBe("直した");
    expect(out[1].place).toBe(3);
    expect(rs[0].text).toBe("text-a");
  });

  it("exclude で skip へ、restore で元の kind・入れる場所・文に戻る", () => {
    const out = exclude([rec("a", { kind: "correct", place: 3, text: "直した" })], "a");
    expect(out[0].kind).toBe("skip");
    const back = restore(out, "a");
    expect(back[0]).toMatchObject({ kind: "correct", place: 3, text: "直した" });
    expect(back[0].prevKind).toBeUndefined();
  });

  it("canApply: 未決・空の文・入れる行 0 件は不可。skip の未決は数えない", () => {
    expect(canApply([rec("a")])).toBe(true);
    expect(canApply([rec("a"), rec("b", { place: null })])).toBe(false);
    expect(canApply([rec("a", { text: "  " })])).toBe(false);
    expect(canApply([rec("a", { kind: "skip", place: null })])).toBe(false);
    expect(canApply([])).toBe(false);
    expect(canApply([rec("a"), rec("b", { kind: "skip", place: null })])).toBe(true);
    expect(unresolvedCount([rec("a", { place: null }), rec("b", { kind: "skip", place: null })])).toBe(1);
  });

  it("toInsertItems: 紙の上から下の順・box 無しは元の順で後ろ・skip と未決は入れない", () => {
    const rs = [
      rec("nobox1", { place: 3 }),
      rec("low", { box: [0, 0.8, 0.1, 0.1], place: 3 }),
      rec("high", { box: [0, 0.1, 0.1, 0.1], place: 0, text: " 先 " }),
      rec("skip", { kind: "skip" }),
      rec("open", { place: null }),
      rec("nobox2", { place: 1 }),
    ];
    const items = toInsertItems(rs, outline);
    expect(items.map((i) => i.recordId)).toEqual(["high", "low", "nobox1", "nobox2"]);
    expect(items[0]).toMatchObject({ place: 0, text: "先", edited: true });
    expect(items[1]).toMatchObject({ place: 3, edited: false });
  });

  it("toInsertItems: 範囲外の場所・空の文は入れない", () => {
    expect(toInsertItems([rec("a", { place: 9 }), rec("b", { text: " " }), rec("c", { place: -1 })], outline)).toEqual([]);
  });

  it("hasNumber: 半角・全角の数字", () => {
    expect(hasNumber("26 度")).toBe(true);
    expect(hasNumber("２６度")).toBe(true);
    expect(hasNumber("こねる")).toBe(false);
  });
});

describe("review-state のセル", () => {
  it("setCell は対象の行だけ変える。setPlace で cell は null に戻る", () => {
    const rs = [rec("a", { cell: [2, 3] }), rec("b")];
    const out = setCell(rs, "b", [3, 1]);
    expect(out[0].cell).toEqual([2, 3]);
    expect(out[1].cell).toEqual([3, 1]);
    expect(setCell(out, "b", null)[1].cell).toBeNull();
    const moved = setPlace(out, "a", 3);
    expect(moved[0]).toMatchObject({ place: 3, cell: null });
    expect(moved[1].cell).toEqual([3, 1]);
  });

  it("toInsertItems は cell も返す（訂正・名前つきの行は cell が null のまま）", () => {
    const items = toInsertItems(
      [
        rec("a", { cell: [2, 3] }),
        rec("b", { kind: "correct", text: "水・計画: 訂正: 170 → 175", cell: null }),
      ],
      outline,
    );
    expect(items.map((i) => i.cell)).toEqual([[2, 3], null]);
    expect(items[1].text).toBe("水・計画: 訂正: 170 → 175");
  });
});
