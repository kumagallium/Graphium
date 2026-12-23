import { describe, expect, it } from "vitest";
import { isListMissing, mergeListedState, NOTHING_LISTED } from "./list-read-state";

describe("mergeListedState", () => {
  it("一度も読めていない一覧があれば「欠けている」", () => {
    expect(isListMissing(mergeListedState(NOTHING_LISTED, false, true))).toBe(true);
    expect(isListMissing(mergeListedState(NOTHING_LISTED, true, false))).toBe(true);
    expect(isListMissing(mergeListedState(NOTHING_LISTED, true, true))).toBe(false);
  });

  it("一度読めた後の失敗では欠けた扱いに戻さない", () => {
    const ok = mergeListedState(NOTHING_LISTED, true, true);
    expect(isListMissing(mergeListedState(ok, false, false))).toBe(false);
  });
});
