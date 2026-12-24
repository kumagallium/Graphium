// 本文より下の余白を押したら、末尾に書き始められるようにする
//
// BlockNote が用意しているのは本文のすぐ下の高さ 30px ほどの帯だけで、
// それより下を押しても何も起きない。紙や文書作成ソフトと同じように、
// 下の白いところならどこでも書き始められるようにする。
//
// 拾うのは「本文を入れている枠そのものの地」を押したときだけ。
// ボタンや下の欄など、ほかの部品を押したときは何もしない。
// エディタの置き場所（ノート・サイドピーク）を問わないよう、document で受ける。

import { focusDocumentEnd } from "./tail-paragraph";

/** この距離より動いたら、押下ではなく文字の選択などのドラッグとみなす */
const CLICK_SLOP_PX = 4;

/** 本文を縦に送っている枠。見つからなければ null */
function findScroller(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

/** この押下が「本文より下の余白」か */
export function isBelowBodyPress(event: MouseEvent, editorDom: HTMLElement): boolean {
  if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  // 本文を包んでいる要素の地だけ（中の部品を押したときは、その部品が祖先でないので外れる）
  if (!target.contains(editorDom)) return false;
  const limit = findScroller(editorDom) ?? editorDom.parentElement;
  if (!limit || !limit.contains(target)) return false;
  // スクロールバーの上は除く
  if (target.clientWidth > 0 && event.clientX - target.getBoundingClientRect().left > target.clientWidth) {
    return false;
  }
  const body = editorDom.querySelector<HTMLElement>(".bn-block-group") ?? editorDom;
  return event.clientY > body.getBoundingClientRect().bottom;
}

/** 余白の押下を受ける。返り値で外す */
export function attachBelowBodyClick(editor: any, doc: Document = document): () => void {
  let down: { x: number; y: number } | null = null;

  const editorDom = (): HTMLElement | null => {
    try {
      return editor?.domElement ?? null;
    } catch {
      return null; // マウント前・破棄後
    }
  };
  const onMouseDown = (e: MouseEvent) => {
    const dom = editorDom();
    down = dom && editor.isEditable && isBelowBodyPress(e, dom) ? { x: e.clientX, y: e.clientY } : null;
  };
  const onClick = (e: MouseEvent) => {
    const start = down;
    down = null;
    const dom = editorDom();
    if (!start || !dom || !editor.isEditable || !isBelowBodyPress(e, dom)) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP_PX) return;
    focusDocumentEnd(editor);
  };

  doc.addEventListener("mousedown", onMouseDown);
  doc.addEventListener("click", onClick);
  return () => {
    doc.removeEventListener("mousedown", onMouseDown);
    doc.removeEventListener("click", onClick);
  };
}
