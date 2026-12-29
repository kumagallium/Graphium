// 素材の一覧（表）の列の幅と、狭いときに隠す順。削除の列が画面の外へ出ないように、
// 補助の列から隠す: ページ数 → 資料の日付 → 参照 → 日付。並べ替えは列の見出しからしか
// 選べないので、並べている列は隠さない（日付は既定の並びなので除く）。
// 幅の数値は AssetGalleryView の th の w-[…] と揃える。

import type { ColumnPlan, HideableColumn } from "../../lib/responsive-columns";

export type AssetListHideableColumn = "pageCount" | "sourceDate" | "usedIn" | "date";

/** 名前列の最小幅 */
const NAME_MIN_WIDTH = 160;
/** 全部隠してもなお収まらない枠だけ、名前をここまで詰める */
const NAME_COMPACT_MIN_WIDTH = 100;
/** チェック 36 + サムネイル 56 + 削除 40 */
const FIXED_WIDTH = 132;

export function buildAssetListColumnPlan(opts: {
  hasPageCount: boolean;
  hasSourceDate: boolean;
  sortKey: string;
}): ColumnPlan<AssetListHideableColumn> {
  const order: HideableColumn<AssetListHideableColumn>[] = [
    ...(opts.hasPageCount ? [{ key: "pageCount" as const, width: 72 }] : []),
    ...(opts.hasSourceDate ? [{ key: "sourceDate" as const, width: 104 }] : []),
    { key: "usedIn", width: 88 },
    { key: "date", width: 140 },
  ];
  let baseWidth = FIXED_WIDTH + NAME_MIN_WIDTH;
  const hideable = order.filter((c) => {
    if (c.key !== opts.sortKey) return true;
    baseWidth += c.width;
    return false;
  });
  return { baseWidth, hideable, floorWidth: baseWidth - (NAME_MIN_WIDTH - NAME_COMPACT_MIN_WIDTH) };
}
