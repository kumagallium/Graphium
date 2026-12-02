import { describe, it, expect } from "vitest";
import type { RoutedRecord, RoutingStep } from "./types";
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
    expect(toInsertItems(rs, steps, null)).toEqual([
      { stepBlockId: "s1", text: "[00:05] 先" },
      { stepBlockId: "s2", text: "[01:05] 後" },
    ]);
  });

  it("toInsertItems: 録音の開始時刻があれば実時刻", () => {
    const start = new Date(2026, 11, 2, 10, 0);
    const items = toInsertItems([rec("a", { startMs: 5 * 60_000 })], steps, start);
    expect(items[0].text).toBe("[10:05] memo-a");
  });
});
