// 写真やファイル、素材のリンクを入れた直後に、続けて打てる所へカーソルを置く
//
// 入れた直後はそのブロックが選ばれたままになることがあり、打った文字はどこにも入らない
// （BlockNote の NodeSelectionKeyboard が文字キーを止める。自分で写真を押して選んだときの守りなので外さない）。
// 素材を選ぶ窓が閉じるとフォーカスが body に落ちるので、本文にも戻す。

type AnyEditor = any;

// features/ai-assistant/focus-inserted-answer と同じ見分け方
const isTouchDevice = () => !!window.matchMedia?.("(pointer: coarse)").matches;

// 素材を選ぶ窓を開く直前に、本文で書いていたエディタ
const typingBeforePick = new WeakSet<object>();

/** 素材を選ぶ窓を開くときに呼ぶ。触る画面でも、書いていた人には本文へ戻す */
export function rememberTypingBeforePick(editor: AnyEditor): void {
  if (editor.isFocused()) typingBeforePick.add(editor);
  else typingBeforePick.delete(editor);
}

/** 選ばずに窓を閉じたときに呼ぶ（別の入口から開いた次の回へ持ち越さない） */
export function forgetTypingBeforePick(editor: AnyEditor): void {
  if (editor) typingBeforePick.delete(editor);
}

/**
 * 素材を選んだあとに本文へ戻すか。触る画面で呼ぶと画面のキーボードが出るので、
 * 開く前に書いていた（キーボードが出ていた）ときだけにする。
 */
function resumesTyping(editor: AnyEditor): boolean {
  const wasTyping = typingBeforePick.delete(editor);
  return wasTyping || !isTouchDevice();
}

/**
 * 本文へフォーカスを戻す。触る画面では呼ばない（素材を選んだだけで画面のキーボードが出る）。
 * 題などの本文の外の入力欄にいるときも持ってこない。
 */
function focusEditor(editor: AnyEditor): void {
  if (isTouchDevice()) return;
  const active = document.activeElement;
  const elsewhere =
    !!active?.matches?.("input, textarea, [contenteditable='true']") && !editor.isWithinEditor?.(active);
  if (!elsewhere) editor.focus();
}

/**
 * blockId の下の空の段落へカーソルを置く。下が空の段落でなければ 1 つ足す
 * （中身のある段落の先頭に置くと、打った文字が次の文に混ざる）。
 */
function placeCaretBelow(editor: AnyEditor, blockId: string): void {
  let target = editor.getNextBlock(blockId);
  const isEmptyParagraph =
    target?.type === "paragraph" && Array.isArray(target.content) && target.content.length === 0;
  if (!isEmptyParagraph) target = editor.insertBlocks([{ type: "paragraph" }], blockId, "after")[0];
  editor.setTextCursorPosition(target.id, "start");
}

/**
 * 素材を選んで入れるとき（「/画像」など）。anchor の下にブロックを入れ、その下の段落へ移る。
 */
export function insertMediaBlock(
  editor: AnyEditor,
  anchor: { id: string },
  block: unknown,
  { removeAnchor = false } = {},
): void {
  const [inserted] = editor.insertBlocks([block], anchor.id, "after");
  if (removeAnchor) editor.removeBlocks([anchor.id]);
  placeCaretBelow(editor, inserted.id);
  // 選ぶ窓の検索欄にフォーカスがあるまま呼ばれる（窓はこのあと閉じる）
  if (resumesTyping(editor)) editor.focus();
}

/**
 * 素材の @リンクや、表のセルの画像を入れる。入れたすぐ後ろから打てるようにする。
 * clearBlock は「/」だけのブロックを空にしてから入れるとき。
 */
export function insertInlineAtSlash(
  editor: AnyEditor,
  currentBlock: { id: string; type?: string },
  inline: unknown[],
  { clearBlock = false, onInserted }: { clearBlock?: boolean; onInserted?: () => void } = {},
): void {
  if (clearBlock) editor.updateBlock(currentBlock, { type: "paragraph", content: [] });
  // 表は、カーソルのあるセルのまま入れる（ブロックの末尾へ移すと、最後のセルになる）
  if (currentBlock.type !== "table") {
    editor.setTextCursorPosition(editor.getBlock(currentBlock.id) ?? currentBlock, "end");
  }
  const resume = resumesTyping(editor);
  setTimeout(() => {
    editor.insertInlineContent(inline);
    onInserted?.();
    if (resume) editor.focus();
  }, 0);
}

/** 1 回のドロップ・貼り付けの控え */
export type MediaGesture = {
  /** 操作の直後か。1 つ目はカーソルがどこにあっても移す */
  fresh: boolean;
  /** この操作でまだ入っていないファイル名。ここに無いアップロードは「ファイルを選ぶ」から */
  pending: string[];
  /** この操作で入れたブロック。まとめて入れたときは、並びの一番下の下へ移る */
  inserted: Set<string>;
  /** こちらが最後にカーソルを置いた段落 */
  caret: string | null;
  /** 前のファイルが終わった時点で、カーソルがまだその段落にあったか */
  onCaret: boolean;
};

export const newMediaGesture = (): MediaGesture => ({
  fresh: false,
  pending: [],
  inserted: new Set(),
  caret: null,
  onCaret: false,
});

/** ドロップ・貼り付けを受けたときに呼ぶ。1 つ目のアップロードは同じ処理の流れの中で始まる */
export function beginMediaGesture(files: ArrayLike<{ name: string }> | undefined): MediaGesture {
  const gesture = { ...newMediaGesture(), fresh: true, pending: Array.from(files ?? [], (f) => f.name) };
  setTimeout(() => {
    // 始まらなかった操作（表のセルへの画像など）の控えは残さない
    if (gesture.fresh) gesture.pending = [];
    gesture.fresh = false;
  }, 0);
  return gesture;
}

/** editor.onUploadStart から呼ぶ。返り値は、そのアップロードが終わったときに呼ぶ処理 */
export function moveCaretForUpload(
  editor: AnyEditor,
  blockId: string,
  gesture: MediaGesture,
): (() => void) | undefined {
  const block = editor.getBlock(blockId);
  // 中身のあるブロックは置き換え。段落は足さない
  if (!block || block.props?.url) return;
  const cursorId = () => editor.getTextCursorPosition()?.block?.id;
  const at = gesture.pending.indexOf(block.props?.name);

  if (at < 0) {
    // ブロックの「ファイルを選ぶ」。移すと選ぶ窓が閉じて失敗の文言が見えないので、成功してから移る
    if (cursorId() !== blockId) return;
    // 終わりの知らせは失敗でも、url が入る前にも来る。少し待ってから見る
    return () =>
      void setTimeout(() => {
        // 利用者がよそへ移っていたら、そのままにする
        if (!editor.getBlock(blockId)?.props?.url || cursorId() !== blockId) return;
        placeCaretBelow(editor, blockId);
        focusEditor(editor);
      }, 0);
  }

  // 次のファイルは、この知らせと同じ流れの中で入る。その直前のカーソルの位置を控える
  const noteCaret = () => {
    gesture.onCaret = cursorId() === gesture.caret;
  };

  // ドロップと貼り付けは、始まった時点で移す。終わってからだと、待つ間に移したカーソルを奪う
  gesture.pending.splice(at, 1);
  const cursor = editor.getTextCursorPosition()?.block;
  // 2 つ目以降は前の分を待ってから来る。利用者がよそへ移っていたら、そのままにする
  // blockId が控えの段落なら、その段落が次の写真に変わった（カーソルは次の文へ逃げている）。
  // 利用者がよそにいるときに落とした写真が同じ段落へ入る場合もあるので、直前の位置も見る
  const stayed =
    (blockId === gesture.caret && gesture.onCaret) ||
    cursor?.id === blockId ||
    (cursor?.id === gesture.caret && Array.isArray(cursor?.content) && cursor.content.length === 0);
  if (!gesture.fresh && !stayed) return noteCaret;

  let after = blockId;
  for (let next = editor.getNextBlock(after); next && gesture.inserted.has(next.id); next = editor.getNextBlock(after)) {
    after = next.id;
  }
  placeCaretBelow(editor, after);
  focusEditor(editor);
  gesture.fresh = false;
  gesture.inserted.add(blockId);
  gesture.caret = cursorId() ?? null;
  return noteCaret;
}
