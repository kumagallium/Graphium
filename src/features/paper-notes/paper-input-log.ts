// 紙の写真から入った段落の記録を、保存（リビジョン）まで溜めておく口。
// 段落を入れた時点で積み、保存時に recordRevision へ渡して編集履歴
// （RevisionSummary.paperInputs）に残す。本文には何も足さない。voice-input-log と同じ作り。

import type { PaperInputRecord } from "../document-provenance/types";

/** ノート ID → (blockId → 記録)。まだ保存していない分だけを持つ */
const pending = new Map<string, Map<string, PaperInputRecord>>();

/** 紙から入った段落を溜める。同じ blockId は上書きする */
export function logPaperInput(noteId: string, rec: PaperInputRecord): void {
  let m = pending.get(noteId);
  if (!m) {
    m = new Map();
    pending.set(noteId, m);
  }
  m.set(rec.blockId, rec);
}

/** 取り消しなどで段落が消えたときに記録も消す */
export function dropPaperInput(noteId: string, blockId: string): void {
  const m = pending.get(noteId);
  if (!m) return;
  m.delete(blockId);
  if (m.size === 0) pending.delete(noteId);
}

/**
 * 保存する文書にある段落の分だけ取り出し、取り出した分は消す。
 * 文書に無い段落の分（保存前に消えた）は捨てる。
 */
export function takePaperInputs(noteId: string, existingBlockIds: Set<string>): PaperInputRecord[] {
  const m = pending.get(noteId);
  if (!m) return [];
  const out: PaperInputRecord[] = [];
  for (const rec of m.values()) {
    if (existingBlockIds.has(rec.blockId)) out.push(rec);
  }
  pending.delete(noteId);
  return out;
}

/** 取り出した分を戻す（保存の失敗で失わないため）。同じ blockId は新しい記録を優先 */
export function restorePaperInputs(noteId: string, recs: PaperInputRecord[]): void {
  for (const rec of recs) {
    if (pending.get(noteId)?.has(rec.blockId)) continue;
    logPaperInput(noteId, rec);
  }
}

/** テスト用: 全部消す */
export function resetPaperInputLog(): void {
  pending.clear();
}
