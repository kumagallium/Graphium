// 紙の写真から入った段落の記録を、保存（リビジョン）まで溜めておく口。
// 段落を入れた時点で積み、保存時に recordRevision へ渡して編集履歴
// （RevisionSummary.paperInputs）に残す。本文には何も足さない。voice-input-log と同じ作り。

import type { PaperInputRecord } from "../document-provenance/types";

/** 溜めるキー: blockId ＋ セル（同じ表の複数のセルが上書きし合わないように） */
const keyOf = (rec: PaperInputRecord): string => (rec.cell ? `${rec.blockId}\u0000${rec.cell.row},${rec.cell.col}` : rec.blockId);

/** ノート ID → (キー → 記録)。まだ保存していない分だけを持つ */
const pending = new Map<string, Map<string, PaperInputRecord>>();

/** 紙から入った段落（表のセル）を溜める。同じ blockId・同じセルは上書きする */
export function logPaperInput(noteId: string, rec: PaperInputRecord): void {
  let m = pending.get(noteId);
  if (!m) {
    m = new Map();
    pending.set(noteId, m);
  }
  m.set(keyOf(rec), rec);
}

/** 取り消しなどで段落（表）が消えたときに記録も消す（その blockId のセルの分も全部） */
export function dropPaperInput(noteId: string, blockId: string): void {
  const m = pending.get(noteId);
  if (!m) return;
  for (const [k, rec] of m) if (rec.blockId === blockId) m.delete(k);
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

/** 取り出した分を戻す（保存の失敗で失わないため）。同じキー（blockId・セル）は新しい記録を優先 */
export function restorePaperInputs(noteId: string, recs: PaperInputRecord[]): void {
  for (const rec of recs) {
    if (pending.get(noteId)?.has(keyOf(rec))) continue;
    logPaperInput(noteId, rec);
  }
}

/** テスト用: 全部消す */
export function resetPaperInputLog(): void {
  pending.clear();
}
