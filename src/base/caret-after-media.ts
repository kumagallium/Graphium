// ドロップ・貼り付けで入れた写真やファイルの下に、カーソルを移す
//
// 入れた直後はそのブロックが選ばれたままになることがあり、打った文字はどこにも入らない
// （BlockNote の NodeSelectionKeyboard が文字キーを止める。自分で写真を押して選んだときの守りなので外さない）。
// 移すのはアップロードを始めた時点。終わってから移すと、待つ間に利用者が移したカーソルを奪う。

import { focusParagraphAfter } from "./tail-paragraph";

type AnyEditor = any;

/** 1 回のドロップ・貼り付けの控え */
export type MediaGesture = {
  /** 操作の直後か。1 つ目はカーソルがどこにあっても移す */
  fresh: boolean;
  /** この操作で入れたブロック。まとめて入れたときは、並びの一番下の下へ移る */
  inserted: Set<string>;
  /** こちらが最後にカーソルを置いた段落 */
  caret: string | null;
};

export const newMediaGesture = (): MediaGesture => ({ fresh: false, inserted: new Set(), caret: null });

/** ドロップ・貼り付けを受けたときに呼ぶ。1 つ目のアップロードは同じ処理の流れの中で始まる */
export function beginMediaGesture(): MediaGesture {
  const gesture = { ...newMediaGesture(), fresh: true };
  setTimeout(() => (gesture.fresh = false), 0);
  return gesture;
}

/**
 * 素材を選んで入れるとき（「/画像」など）。anchor の下にブロックを入れ、その下の段落へ移る。
 * 選ぶ窓が閉じるとフォーカスが body に落ちるので、本文へ戻す。
 */
export function insertMediaBlock(
  editor: AnyEditor,
  anchor: { id: string },
  block: unknown,
  { removeAnchor = false } = {},
): void {
  const [inserted] = editor.insertBlocks([block], anchor.id, "after");
  if (removeAnchor) editor.removeBlocks([anchor.id]);
  focusParagraphAfter(editor, inserted.id);
}

/** editor.onUploadStart から呼ぶ */
export function moveCaretBelowUpload(editor: AnyEditor, blockId: string, gesture: MediaGesture): void {
  const block = editor.getBlock(blockId);
  // 中身のあるブロックは置き換え。段落は足さない
  if (!block || block.props?.url) return;
  const cursor = editor.getTextCursorPosition()?.block;
  // 2 つ目以降は前の分を待ってから来る。利用者がよそへ移っていたら、そのままにする
  const stayed =
    cursor?.id === blockId ||
    (cursor?.id === gesture.caret && Array.isArray(cursor?.content) && cursor.content.length === 0);
  if (!gesture.fresh && !stayed) return;

  let after = blockId;
  for (let next = editor.getNextBlock(after); next && gesture.inserted.has(next.id); next = editor.getNextBlock(after)) {
    after = next.id;
  }
  // 本文の外の入力欄（題など）にいるときは、フォーカスを持ってこない
  const active = document.activeElement;
  focusParagraphAfter(editor, after, {
    focus: gesture.fresh || !active || active === document.body || !!editor.isWithinEditor?.(active),
  });
  gesture.fresh = false;
  gesture.inserted.add(blockId);
  gesture.caret = editor.getTextCursorPosition()?.block?.id ?? null;
}
