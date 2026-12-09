// 「ノートを開いたら、そのノートのチャットに一度だけ送る質問」の受け渡し
//
// 素材の画面（NoteApp 側）でノートを作り、開いたエディタ（NoteEditorInner 側）が質問を送る。
// 両者は別のコンポーネントで、ノートを開くのは画面の切り替えのあとなので、ノート ID で預けて、
// エディタの準備ができたときに 1 回だけ取り出す（取り出したら消える）。

const queued = new Map<string, string>();

export function queueNoteChat(noteId: string, question: string): void {
  queued.set(noteId, question);
}

export function takeNoteChat(noteId: string): string | null {
  const q = queued.get(noteId);
  if (q === undefined) return null;
  queued.delete(noteId);
  return q;
}
