// メモ一覧の並び替え。
//
// - 既定は作成日の新しい順（ノート一覧・ナレッジ一覧と同じ）
// - 付け先・フォルダが空のメモは、向きに関係なく最後に置く（空の行が先頭に固まらないように）
// - 値が同じメモは、作成日の新しい順に並べる

import type { CaptureEntry } from "./capture-store";

export type MemoSortKey = "createdAt" | "text" | "source" | "usedIn" | "folder" | "knowledge";
export type MemoSortDirection = "asc" | "desc";

export const MEMO_SORT_LABEL_KEYS: Record<MemoSortKey, string> = {
  createdAt: "memo.colDate",
  text: "memo.colText",
  source: "memo.colSource",
  usedIn: "memo.colUsedIn",
  folder: "nav.noteContexts",
  knowledge: "nav.knowledgeColumn",
};

/** 列を選んだときの最初の向き。文字の列は昇順、日付と件数は降順 */
export function initialMemoSortDirection(key: MemoSortKey): MemoSortDirection {
  return key === "text" || key === "source" || key === "folder" ? "asc" : "desc";
}

export function sortMemos(
  memos: readonly CaptureEntry[],
  key: MemoSortKey,
  direction: MemoSortDirection,
  options: { collation?: string; sourceLabelOf?: (memo: CaptureEntry) => string | undefined } = {},
): CaptureEntry[] {
  const sign = direction === "desc" ? -1 : 1;
  const time = (m: CaptureEntry) => Date.parse(m.createdAt) || 0;
  const label = (m: CaptureEntry): string => {
    if (key === "text") return m.text.trim();
    if (key === "source") return options.sourceLabelOf?.(m) ?? "";
    return m.noteContexts?.[0] ?? "";
  };
  const compare = (a: CaptureEntry, b: CaptureEntry): number => {
    switch (key) {
      case "createdAt":
        return sign * (time(a) - time(b));
      case "usedIn":
        return sign * ((a.usedIn?.length ?? 0) - (b.usedIn?.length ?? 0));
      case "knowledge":
        return sign * ((a.knowledgedInto?.length ?? 0) - (b.knowledgedInto?.length ?? 0));
      default: {
        const la = label(a);
        const lb = label(b);
        if (!la || !lb) return Number(!la) - Number(!lb);
        return sign * la.localeCompare(lb, options.collation);
      }
    }
  };
  return [...memos].sort((a, b) => compare(a, b) || time(b) - time(a));
}
