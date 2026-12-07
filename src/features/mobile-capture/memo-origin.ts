// メモの一覧を「どこから来たメモか」で絞るための分類。
// - paper: 紙の写真の書き込みを AI が読んで作ったメモ（generatedBy.activity === "paper-read"）
// - note: ノート（ブロック・ステップ・グラフの線を含む）に付けたメモ
// - material: 素材（引用・Web クリップ・素材ブロック）に付けたメモ
// - none: どこにも付けていないメモ（思いつき・どのアプリからでもメモ・スマホなど）
// 紙のメモはノートにも付いているが、紙だけに数える（ノートの分に混ぜると、手で書いたメモと見分けられない）。
// 素材ブロックのメモは素材とノートの両方を持つので、両方に数える（絞り込みは OR）。

import type { CaptureEntry } from "./capture-store";

export type MemoOrigin = "none" | "note" | "material" | "paper";

/** 並び順（絞り込みの選択肢の順） */
export const MEMO_ORIGINS: readonly MemoOrigin[] = ["none", "note", "material", "paper"];

type OriginFields = Pick<CaptureEntry, "sourceAsset" | "sourceNote" | "sourceEdge" | "generatedBy">;

/** メモが当たる分類（1 つ以上） */
export function memoOrigins(c: OriginFields): MemoOrigin[] {
  if (c.generatedBy?.activity === "paper-read") return ["paper"];
  const out: MemoOrigin[] = [];
  if (c.sourceNote || c.sourceEdge) out.push("note");
  if (c.sourceAsset) out.push("material");
  return out.length > 0 ? out : ["none"];
}

/** 選んだ分類のどれかに当たるメモだけ残す（何も選んでいなければそのまま） */
export function filterByMemoOrigin<T extends OriginFields>(captures: T[], wanted: readonly string[]): T[] {
  if (wanted.length === 0) return captures;
  const set = new Set(wanted);
  return captures.filter((c) => memoOrigins(c).some((o) => set.has(o)));
}

/** 分類ごとの件数（絞り込みの選択肢に出す。0 件の分類は出さない） */
export function countMemoOrigins(captures: readonly OriginFields[]): Map<MemoOrigin, number> {
  const counts = new Map<MemoOrigin, number>();
  for (const c of captures) for (const o of memoOrigins(c)) counts.set(o, (counts.get(o) ?? 0) + 1);
  return counts;
}
