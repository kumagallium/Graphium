import { describe, expect, it } from "vitest";
import { resolveHiddenCount } from "../../lib/responsive-columns";
import { buildAssetListColumnPlan } from "./asset-list-columns";

const hiddenKeys = (width: number, sortKey = "uploadedAt") => {
  const plan = buildAssetListColumnPlan({ hasPageCount: true, hasSourceDate: true, sortKey });
  return plan.hideable.slice(0, resolveHiddenCount(width, plan)).map((c) => c.key);
};

describe("素材の一覧の列", () => {
  it("広い枠では隠さない", () => {
    expect(hiddenKeys(976)).toEqual([]);
  });

  it("iPad の枠では補助の列から隠し、日付は残す", () => {
    expect(hiddenKeys(464)).toEqual(["pageCount", "sourceDate", "usedIn"]);
  });

  it("スマホの枠では日付も隠し、名前と削除だけにする", () => {
    expect(hiddenKeys(342)).toEqual(["pageCount", "sourceDate", "usedIn", "date"]);
  });

  it("並べ替えに使っている列は隠さない", () => {
    expect(hiddenKeys(342, "usedIn")).not.toContain("usedIn");
  });
});
