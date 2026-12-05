// ステップ（手順のカード）のメモ — 純関数
//
// ブロックに付けたメモ（ブロックのメニューの「メモ」。sourceNote に blockId を持ち、sourceEdge は無い）を、
// 図のステップのカードに件数の印で出すための集計。ステップのカードの id は、そのステップの
// ブロックの blockId と同じ。線のメモ（edge-memo.ts）と同じ規則で、アーカイブ・ゴミ箱は数えない。

import type { Rect } from "../../ui/floating-position";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";

/**
 * StepFlowView に渡す「ステップのメモ」の口。渡さなければ何も変わらない
 * （系譜・プロセス一覧・共有表示・ストーリー・計画ノートの工程グラフは渡さない）
 */
export type StepMemos = {
  /** そのステップ（blockId）のメモの件数 */
  count(blockId: string): number;
  /** 書ける画面か（false = 読むだけ。印の案内文を「読める」だけにする） */
  canWrite: boolean;
  /**
   * メモの小窓を開く。anchor は印の矩形（画面座標）。
   * 同じステップの小窓が開いているときに印を押したら閉じる（開閉の切り替え）
   */
  onOpen(blockId: string, anchor: Rect): void;
};

/** wiki: / skill: の接頭辞を外す（buildEdgeMemoIndex と同じ規則） */
function stripDocKeyPrefixLocal(id: string): string {
  return id.replace(/^(wiki|skill):/, "");
}

/**
 * ノート `noteFileId` のブロックのメモを、blockId ごとに集める（新しい順）。
 * 対象: アーカイブ・ゴミ箱でないメモで、sourceNote.fileId がこのノートかつ blockId があり、
 * sourceEdge を持たないもの
 */
export function buildStepMemoIndex(
  captureIndex: CaptureIndex | null | undefined,
  noteFileId: string | null | undefined,
): Map<string, CaptureEntry[]> {
  const index = new Map<string, CaptureEntry[]>();
  if (!captureIndex || !noteFileId) return index;
  const own = stripDocKeyPrefixLocal(noteFileId);
  for (const c of captureIndex.captures) {
    if (c.archivedAt || c.deletedAt) continue;
    if (c.sourceEdge) continue;
    const note = c.sourceNote;
    if (!note?.fileId || !note.blockId) continue;
    if (stripDocKeyPrefixLocal(note.fileId) !== own) continue;
    const list = index.get(note.blockId);
    if (list) list.push(c);
    else index.set(note.blockId, [c]);
  }
  for (const list of index.values()) list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return index;
}
