import { describe, it, expect } from "vitest";
import type { PaperRecord, PaperStep } from "./types";
import { setText, setStep, exclude, restore, canApply, toInsertItems, unresolvedCount, hasNumber } from "./review-state";

const rec = (id: string, over: Partial<PaperRecord> = {}): PaperRecord => ({
  id,
  read: `read-${id}`,
  text: `text-${id}`,
  initialText: `text-${id}`,
  step: 1,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});
const steps: PaperStep[] = [
  { blockId: "s1", title: "計量" },
  { blockId: "s2", title: "こねる" },
];

describe("review-state", () => {
  it("setText / setStep は対象の行だけ変える", () => {
    const rs = [rec("a"), rec("b")];
    const out = setStep(setText(rs, "a", "直した"), "b", 2);
    expect(out[0].text).toBe("直した");
    expect(out[1].step).toBe(2);
    expect(rs[0].text).toBe("text-a");
  });

  it("exclude で skip へ、restore で元の kind・付け先・文に戻る", () => {
    const out = exclude([rec("a", { kind: "correct", step: 2, text: "直した" })], "a");
    expect(out[0].kind).toBe("skip");
    const back = restore(out, "a");
    expect(back[0]).toMatchObject({ kind: "correct", step: 2, text: "直した" });
    expect(back[0].prevKind).toBeUndefined();
  });

  it("canApply: 未決・空の文・入れる行 0 件は不可。skip の未決は数えない", () => {
    expect(canApply([rec("a")])).toBe(true);
    expect(canApply([rec("a"), rec("b", { step: null })])).toBe(false);
    expect(canApply([rec("a", { text: "  " })])).toBe(false);
    expect(canApply([rec("a", { kind: "skip", step: null })])).toBe(false);
    expect(canApply([])).toBe(false);
    expect(canApply([rec("a"), rec("b", { kind: "skip", step: null })])).toBe(true);
    expect(unresolvedCount([rec("a", { step: null }), rec("b", { kind: "skip", step: null })])).toBe(1);
  });

  it("toInsertItems: 紙の上から下の順・box 無しは元の順で後ろ・skip と未決は入れない", () => {
    const rs = [
      rec("nobox1", { step: 2 }),
      rec("low", { box: [0, 0.8, 0.1, 0.1], step: 2 }),
      rec("high", { box: [0, 0.1, 0.1, 0.1], step: 1, text: " 先 " }),
      rec("skip", { kind: "skip" }),
      rec("open", { step: null }),
      rec("nobox2", { step: 1 }),
    ];
    const items = toInsertItems(rs, steps);
    expect(items.map((i) => i.recordId)).toEqual(["high", "low", "nobox1", "nobox2"]);
    expect(items[0]).toMatchObject({ stepBlockId: "s1", text: "先", edited: true });
    expect(items[1].edited).toBe(false);
  });

  it("toInsertItems: 範囲外の付け先・空の文は入れない", () => {
    expect(toInsertItems([rec("a", { step: 9 }), rec("b", { text: " " })], steps)).toEqual([]);
  });

  it("hasNumber: 半角・全角の数字", () => {
    expect(hasNumber("26 度")).toBe(true);
    expect(hasNumber("２６度")).toBe(true);
    expect(hasNumber("こねる")).toBe(false);
  });
});
