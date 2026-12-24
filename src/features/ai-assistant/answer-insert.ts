// ノートに紐づかないチャットの答えを、添えた 1 件のノートへ入れるための判定と受け渡し。
// チャットの画面はエディタを持たないので、ノートを開いてから、そのエディタに入れてもらう。

import { useEffect, useRef } from "react";

/** ノートを開いてから入れる依頼 */
export type PendingAnswerInsert = { noteId: string; markdown: string };

type NoteLike = { noteId: string; source?: string; deletedAt?: string; archivedAt?: string };

/**
 * 「ノートに反映」の行き先。添えているのが自分のノート 1 件のときだけ返す。
 * 0 件・2 件以上・ナレッジ・スキル・索引に無いもの（共有のノート）・ゴミ箱・アーカイブは null
 */
export function answerInsertTarget(
  attachedNoteIds: readonly string[] | undefined,
  notes: readonly NoteLike[] | undefined,
): string | null {
  if (attachedNoteIds?.length !== 1) return null;
  const note = notes?.find((n) => n.noteId === attachedNoteIds[0]);
  if (!note || note.deletedAt || note.archivedAt || note.source === "ai" || note.source === "skill") return null;
  return note.noteId;
}

/** 依頼先のノートのエディタで、用意が済んでから 1 回だけ入れる */
export function usePendingAnswerInsert({
  pending,
  noteId,
  ready,
  restored,
  insert,
  onConsumed,
}: {
  pending: PendingAnswerInsert | null | undefined;
  /** このエディタが開いているノート */
  noteId: string | null;
  /** エディタができたか */
  ready: boolean;
  /** 初期データ（ラベルなど）の復元が済んだか。ref を読む関数を渡す */
  restored: () => boolean;
  insert: (markdown: string) => void;
  onConsumed: (() => void) | undefined;
}): void {
  const doneRef = useRef<PendingAnswerInsert | null>(null);
  const latest = useRef({ restored, insert, onConsumed });
  latest.current = { restored, insert, onConsumed };
  useEffect(() => {
    if (!pending || !ready || pending.noteId !== noteId) return;
    // 本文が画面に付くのを 1 コマ待つ（入れた場所へのスクロールとカーソル移動のため）
    const frame = requestAnimationFrame(() => {
      if (doneRef.current === pending || !latest.current.restored()) return;
      doneRef.current = pending;
      latest.current.onConsumed?.();
      latest.current.insert(pending.markdown);
    });
    return () => cancelAnimationFrame(frame);
  }, [pending, noteId, ready]);
}
