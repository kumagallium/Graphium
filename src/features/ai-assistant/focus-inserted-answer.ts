// 答えをノートに反映したあと、入れた文の終わりへカーソルを移す。
// 押したボタンにフォーカスが残ると、直後の ⌘Z / Ctrl+Z が本文に届かず、反映を取り消せない。

type FocusableEditor = {
  setTextCursorPosition: (blockId: string, placement: "start" | "end") => void;
  prosemirrorView?: { dom: HTMLElement } | null;
};

type InsertedBlock = { id: string; content?: unknown; children?: InsertedBlock[] };

/** 入れたブロックのうち、文字を書ける最後のもの（図・数式などで終わるときは、その手前） */
function lastTextBlockId(blocks: ReadonlyArray<InsertedBlock>): string | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const inChildren = lastTextBlockId(blocks[i].children ?? []);
    if (inChildren) return inChildren;
    if (Array.isArray(blocks[i].content)) return blocks[i].id;
  }
  return null;
}

export function focusInsertedAnswer(editor: FocusableEditor, inserted: ReadonlyArray<InsertedBlock>): void {
  const dom = editor.prosemirrorView?.dom;
  if (!dom) return;
  // 触って使う端末では、画面のキーボードが急に出るので動かさない
  if (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches) return;
  // 欄に文字を打っている途中なら奪わない
  const active = document.activeElement;
  if (active instanceof HTMLElement && !dom.contains(active) && (active.matches("input, textarea") || active.isContentEditable)) return;
  const id = lastTextBlockId(inserted);
  if (id) {
    try {
      editor.setTextCursorPosition(id, "end");
    } catch {
      // カーソルを置けなくても、⌘Z が届くようにフォーカスだけは移す
    }
  }
  dom.focus({ preventScroll: true });
}
