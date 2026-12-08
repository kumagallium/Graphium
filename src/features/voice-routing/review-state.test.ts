import { describe, it, expect } from "vitest";
import { END_OF_NOTE, type RoutedRecord, type RoutingStep } from "./types";
import { setMemo, setStep, exclude, restore, canApply, toInsertItems, unresolvedCount } from "./review-state";

const rec = (id: string, over: Partial<RoutedRecord> = {}): RoutedRecord => ({
  utteranceId: id,
  startMs: 0,
  heard: `heard-${id}`,
  kind: "memo",
  step: 1,
  memo: `memo-${id}`,
  ...over,
});
const steps: RoutingStep[] = [
  { blockId: "s1", title: "計量" },
  { blockId: "s2", title: "こねる" },
];

describe("review-state", () => {
  it("setMemo / setStep は対象の行だけ変える", () => {
    const rs = [rec("a"), rec("b")];
    const out = setStep(setMemo(rs, "a", "直した"), "b", 2);
    expect(out[0].memo).toBe("直した");
    expect(out[1].step).toBe(2);
    expect(rs[0].memo).toBe("memo-a");
  });

  it("exclude で skip へ、restore で step null・memo は heard の memo へ戻る", () => {
    const out = exclude([rec("a")], "a");
    expect(out[0].kind).toBe("skip");
    const back = restore(out, "a");
    expect(back[0]).toMatchObject({ kind: "memo", step: null, memo: "heard-a" });
  });

  it("canApply: 未決が残る・入れる行が 0 件なら不可", () => {
    expect(canApply([rec("a")])).toBe(true);
    expect(canApply([rec("a"), rec("b", { step: null })])).toBe(false);
    expect(canApply([rec("a", { kind: "skip", step: null })])).toBe(false);
    expect(canApply([])).toBe(false);
    // skip の行の未決は数えない
    expect(canApply([rec("a"), rec("b", { kind: "skip", step: null })])).toBe(true);
    expect(unresolvedCount([rec("a", { step: null }), rec("b", { kind: "skip", step: null })])).toBe(1);
  });

  it("toInsertItems: 時刻順・空白だけの文と skip・未決は入れない", () => {
    const rs = [
      rec("late", { startMs: 65_000, step: 2, memo: " 後 " }),
      rec("early", { startMs: 5_000, step: 1, memo: "先" }),
      rec("blank", { startMs: 6_000, memo: "  " }),
      rec("skip", { startMs: 7_000, kind: "skip" }),
      rec("none", { startMs: 8_000, step: null }),
      rec("out", { startMs: 9_000, step: 9 }),
    ];
    // 本文の頭に時刻は付けない。録音の中の位置（startMs）を持たせる（話した時刻は編集履歴へ）
    expect(toInsertItems(rs, steps)).toEqual([
      { stepBlockId: "s1", text: "先", startMs: 5_000, tidied: true },
      { stepBlockId: "s2", text: "後", startMs: 65_000, tidied: true },
    ]);
  });

  it("toInsertItems: 聞き取ったままの文なら tidied にしない（句読点・空白の違いは無視）", () => {
    const rs = [
      rec("same", { startMs: 1_000, step: 1, heard: "室温は26度", memo: "室温は 26 度。" }),
      rec("fixed", { startMs: 2_000, step: 1, heard: "小生の温度", memo: "焼成の温度" }),
    ];
    expect(toInsertItems(rs, steps).map((i) => i.tidied)).toEqual([false, true]);
  });
});

describe("付け先「本文の最後」（END_OF_NOTE）", () => {
  it("toInsertItems: 本文の最後は stepBlockId が null。未決ではないので入れられる", () => {
    const rs = [rec("a", { startMs: 2_000, step: END_OF_NOTE, memo: "外" }), rec("b", { startMs: 1_000, step: 1, memo: "内" })];
    expect(canApply(rs)).toBe(true);
    expect(unresolvedCount(rs)).toBe(0);
    expect(toInsertItems(rs, steps).map((i) => [i.stepBlockId, i.text])).toEqual([
      ["s1", "内"],
      [null, "外"],
    ]);
  });

  it("ステップの無いノートでも、本文の最後なら入れる", () => {
    expect(toInsertItems([rec("a", { step: END_OF_NOTE, memo: "x" })], []).map((i) => i.stepBlockId)).toEqual([null]);
  });
});
