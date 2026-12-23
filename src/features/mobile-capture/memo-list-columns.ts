// メモ一覧（リスト表示）の列の幅と、狭いときに隠す順。
//
// メモを横のピークで開くと一覧の枠が狭まるので、補助の列から隠して本文の幅を守る。
// 隠す順: 使用 → 付け先 → ナレッジ化 → フォルダ。本文・リアクション・作成日は隠さない。
// 隠れた列の中身はピークに出る。並び替えの基準はヘッダーのメニューに常に出ている。
// 幅の数値は MemoGalleryView の th の w-[…] と揃える（Tailwind は動的なクラス名を拾えない）。

import type { ColumnPlan, HideableColumn } from "../../lib/responsive-columns";

export type MemoListHideableColumn = "usedIn" | "source" | "knowledge" | "folder";

/** 本文の列の最小幅 */
export const MEMO_LIST_TEXT_MIN_WIDTH = 220;

const WIDTH = {
  checkbox: 36,
  source: 200,
  usedIn: 72,
  folder: 150,
  knowledge: 60,
  reactions: 72,
  createdAt: 126,
  actions: 72,
} as const;

export function buildMemoListColumnPlan(opts: {
  hasSource: boolean;
  hasUsedIn: boolean;
  hasFolder: boolean;
  hasReactions: boolean;
}): ColumnPlan<MemoListHideableColumn> {
  const hideable: HideableColumn<MemoListHideableColumn>[] = [];
  if (opts.hasUsedIn) hideable.push({ key: "usedIn", width: WIDTH.usedIn });
  if (opts.hasSource) hideable.push({ key: "source", width: WIDTH.source });
  hideable.push({ key: "knowledge", width: WIDTH.knowledge });
  if (opts.hasFolder) hideable.push({ key: "folder", width: WIDTH.folder });
  return {
    baseWidth:
      MEMO_LIST_TEXT_MIN_WIDTH +
      WIDTH.checkbox +
      WIDTH.createdAt +
      WIDTH.actions +
      (opts.hasReactions ? WIDTH.reactions : 0),
    hideable,
  };
}
