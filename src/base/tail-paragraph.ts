// 本文の「続きを書く場所」を用意するための小さな操作
//
// 数式・表のように中に文章を打てないブロックを置いたあと、次に打つ場所が無いと
// 打った文字がどこにも入らず消える。ここでは「次の段落へ移る（無ければ作る）」
// 「末尾に段落を足して書き始める」をまとめる。
//
// 本文そのもの（段落の追加）は保存・版・印刷に入るので、足すのは
// 利用者の操作（確定・取り込み・余白の押下）があったときだけにする。

type AnyEditor = any;

/**
 * blockId の次の段落の先頭へカーソルを移す。次が段落でなければ、直後に空の段落を作る。
 */
export function focusParagraphAfter(editor: AnyEditor, blockId: string, { focus = true } = {}): void {
  const block = editor?.getBlock?.(blockId);
  if (!block) return;
  let target = editor.getNextBlock?.(blockId);
  if (target?.type !== "paragraph") {
    target = editor.insertBlocks([{ type: "paragraph" }], blockId, "after")?.[0];
  }
  if (!target) return;
  editor.setTextCursorPosition(target.id, "start");
  if (focus) editor.focus();
}

/**
 * blockId が本文の一番後ろのブロックなら、空の段落を足してカーソルを置く。
 * データの取り込みで表が末尾になったときに使う（末尾でなければ何もしない）。
 *
 * focus を 1 ティック遅らせるのは、取り込みの窓が閉じるときに
 * フォーカスを元の場所へ戻すことがあるため。
 */
export function appendParagraphIfLast(editor: AnyEditor, blockId: string): void {
  const doc = editor?.document;
  if (!Array.isArray(doc) || doc[doc.length - 1]?.id !== blockId) return;
  const paragraph = editor.insertBlocks([{ type: "paragraph" }], blockId, "after")?.[0];
  if (!paragraph) return;
  editor.setTextCursorPosition(paragraph.id, "start");
  setTimeout(() => editor.focus(), 0);
}

/**
 * 本文の末尾に書き始める。末尾が段落ならその終わりへ、そうでなければ段落を足す。
 */
export function focusDocumentEnd(editor: AnyEditor): void {
  const doc = editor?.document;
  const last = Array.isArray(doc) ? doc[doc.length - 1] : undefined;
  if (!last) return;
  // 子を持つ段落は、見た目の末尾が子のほうになるので、後ろに足す
  let target = last.type === "paragraph" && !last.children?.length ? last : undefined;
  target ??= editor.insertBlocks([{ type: "paragraph" }], last.id, "after")?.[0];
  if (!target) return;
  editor.setTextCursorPosition(target.id, "end");
  editor.focus();
}
