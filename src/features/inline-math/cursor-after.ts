// インライン要素の直後へカーソルを置く
//
// インライン要素の描画（React）は ProseMirror の中の位置を持たないので、
// 描いている DOM を含むノードを文書から探して位置を割り出す。

import { TextSelection } from "prosemirror-state";

/** el を描いている typeName のインライン要素の直後の位置。見つからなければ null */
export function findInlinePosAfter(editor: any, el: Node | null, typeName: string): number | null {
  const view = editor?._tiptapEditor?.view;
  if (!view || !el) return null;
  let found: number | null = null;
  view.state.doc.descendants((node: any, pos: number) => {
    if (found !== null) return false;
    if (node.type.name !== typeName) return true;
    const dom = view.nodeDOM(pos);
    if (dom && (dom === el || dom.contains(el))) found = pos + node.nodeSize;
    return false;
  });
  return found;
}

/** pos にカーソルを置いて、本文へフォーカスを戻す */
export function placeCursorAt(editor: any, pos: number): void {
  const view = editor?._tiptapEditor?.view;
  if (!view || pos > view.state.doc.content.size) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  view.focus();
}
