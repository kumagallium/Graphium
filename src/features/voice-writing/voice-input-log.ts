// 声で入った段落の記録を、保存（リビジョン）まで溜めておく口。
// 声で書く・録音から入れるが段落を入れた時点で積み、保存時に recordRevision へ渡して
// 編集履歴（RevisionSummary.voiceInputs）に残す。本文には何も足さない。

import type { VoiceInputRecord } from "../document-provenance/types";

/** ノート ID → (blockId → 記録)。まだ保存していない分だけを持つ */
const pending = new Map<string, Map<string, VoiceInputRecord>>();

/** 声で入った段落を溜める。同じ blockId は上書きする */
export function logVoiceInput(noteId: string, rec: VoiceInputRecord): void {
  let m = pending.get(noteId);
  if (!m) {
    m = new Map();
    pending.set(noteId, m);
  }
  m.set(rec.blockId, rec);
}

/** 溜めている記録を 1 つ読む（消さない） */
export function peekVoiceInput(noteId: string, blockId: string): VoiceInputRecord | undefined {
  return pending.get(noteId)?.get(blockId);
}

/** AI が聞き違いを直した・組み直した印を付ける（記録が無ければ何もしない） */
export function markVoiceInputTidied(noteId: string, blockId: string): void {
  const rec = pending.get(noteId)?.get(blockId);
  if (rec) rec.tidiedByAi = true;
}

/** 取り消しなどで段落が消えたときに記録も消す */
export function dropVoiceInput(noteId: string, blockId: string): void {
  const m = pending.get(noteId);
  if (!m) return;
  m.delete(blockId);
  if (m.size === 0) pending.delete(noteId);
}

/**
 * 保存する文書にある段落の分だけ取り出し、取り出した分は消す。
 * 文書に無い段落の分（保存前に消えた）は捨てる。
 */
export function takeVoiceInputs(
  noteId: string,
  existingBlockIds: Set<string>,
): VoiceInputRecord[] {
  const m = pending.get(noteId);
  if (!m) return [];
  const out: VoiceInputRecord[] = [];
  for (const rec of m.values()) {
    if (existingBlockIds.has(rec.blockId)) out.push(rec);
  }
  pending.delete(noteId);
  return out;
}

/** 取り出した分を戻す（保存の失敗で失わないため）。同じ blockId は新しい記録を優先 */
export function restoreVoiceInputs(noteId: string, recs: VoiceInputRecord[]): void {
  for (const rec of recs) {
    const m = pending.get(noteId);
    if (m?.has(rec.blockId)) continue;
    logVoiceInput(noteId, rec);
  }
}

/** テスト用: 全部消す */
export function resetVoiceInputLog(): void {
  pending.clear();
}

/** ブロックの木から、全ブロックの id を集める（takeVoiceInputs に渡す） */
export function collectBlockIds(blocks: unknown[] | undefined, out: Set<string> = new Set()): Set<string> {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    const blk = b as { id?: unknown; children?: unknown[] };
    if (typeof blk.id === "string") out.add(blk.id);
    collectBlockIds(blk.children, out);
  }
  return out;
}
