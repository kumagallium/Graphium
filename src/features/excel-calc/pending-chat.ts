// 「ノートを開いたら、そのノートのチャットに一度だけ送る質問」の受け渡し
//
// 素材の画面（NoteApp 側）でノートを作り、開いたエディタ（NoteEditorInner 側）が質問を送る。
// 両者は別のコンポーネントで、ノートを開くのは画面の切り替えのあとなので、ノート ID で預けて、
// エディタの準備ができたときに 1 回だけ取り出す（取り出したら消える）。

import { mediaAiBlockReason } from "../source-trust/ai-gate";

const queued = new Map<string, string>();

export function queueNoteChat(noteId: string, question: string): void {
  queued.set(noteId, question);
}

/**
 * 素材から作ったノートに質問を預ける。送ると、ノートに写した素材の中身も AI に渡るので、
 * 素材が「参照しない」（または印を読めない）なら預けずに理由を返す。預けたら null
 */
export async function queueMaterialNoteChat(
  noteId: string,
  question: string,
  fileId: string,
): Promise<"load-failed" | "excluded" | null> {
  const reason = await mediaAiBlockReason(fileId);
  if (reason === null) queueNoteChat(noteId, question);
  return reason;
}

export function takeNoteChat(noteId: string): string | null {
  const q = queued.get(noteId);
  if (q === undefined) return null;
  queued.delete(noteId);
  return q;
}
