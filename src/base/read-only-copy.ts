// 読み取り専用のエディタのコピー。
//
// BlockNote は、選択が書き換えられない要素の中にあるとコピーを作らない。読み取り専用では本文の
// 入れ物ごと書き換えられないので、ブラウザの既定のコピーになり、ブロックの形もアプリ内の印も
// 残らない。ここで、編集できる画面と同じ 3 つの形を置く。
// 置くのは中身だけ。出どころの印は呼び出し側が付ける（自分のノートの画面と、他人の中身を描く画面で
// 印の種類が違う。lib/clipboard-trust.ts）。

import { selectedFragmentToHTML } from "@blocknote/core";

/** 本文の中の位置か。ブロックの描画の中の書き換えられない部分は、ブラウザの既定に任せる */
function isBodyPosition(node: Node | null, root: Element): boolean {
  if (!node || !root.contains(node)) return false;
  for (let el = node instanceof Element ? node : node.parentElement; el && el !== root; el = el.parentElement) {
    if (el.getAttribute("contenteditable") === "false") return false;
  }
  return true;
}

/** 置けたら true（ブラウザの既定のコピーは止める）。当てはまらなければ何もしない */
export function writeReadOnlyCopy(editor: any, event: ClipboardEvent): boolean {
  const view = editor?.prosemirrorView;
  const data = event.clipboardData;
  if (!view || !data || view.editable || view.state.selection.empty) return false;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return false;
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed) return false;
  // 選択が本文の外へはみ出すときは、外の文字を落とさないようにブラウザに任せる
  if (!isBodyPosition(selection.anchorNode, view.dom) || !isBodyPosition(selection.focusNode, view.dom)) return false;
  let written: ReturnType<typeof selectedFragmentToHTML>;
  try {
    written = selectedFragmentToHTML(view, editor);
  } catch (error) {
    console.warn("[graphium] read-only copy fell back to the browser default", error);
    return false;
  }
  event.preventDefault();
  data.clearData();
  data.setData("blocknote/html", written.clipboardHTML);
  data.setData("text/html", written.externalHTML);
  data.setData("text/plain", written.markdown);
  return true;
}
