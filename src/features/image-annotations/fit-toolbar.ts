// 画像の注釈の道具を 1 段で出し、画面からはみ出さない位置に寄せる
//
// 道具は画像の左上に合わせて置くので、画像が道具より狭いと、画像の幅で折り返して
// 2 段目が本文に被る。画像の幅には合わせず 1 段で並べ、右へはみ出すぶんだけ左へ寄せる。
// 見えている幅そのものより広いときだけ折り返す。

/** 端との間に残す余白 px */
const EDGE_PX = 8;

export function fitToolbar(input: {
  /** 寄せる前の道具の左端 */
  left: number;
  width: number;
  /** 道具を出せる範囲の左端と右端 */
  boundsLeft: number;
  boundsRight: number;
}): { shift: number; maxWidth: number } {
  const maxWidth = Math.max(0, input.boundsRight - input.boundsLeft - EDGE_PX * 2);
  const width = Math.min(input.width, maxWidth);
  const overRight = Math.min(0, input.boundsRight - EDGE_PX - (input.left + width));
  // 左へ寄せすぎて、左端の外に出ないようにする
  const shift = Math.max(overRight, Math.min(0, input.boundsLeft + EDGE_PX - input.left));
  return { shift, maxWidth };
}

/** el が見える横の範囲。中身を切る祖先（本文の枠など）と画面の幅の重なり */
export function visibleBounds(el: HTMLElement): { boundsLeft: number; boundsRight: number } {
  let boundsLeft = 0;
  let boundsRight = window.innerWidth;
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflowX = getComputedStyle(node).overflowX;
    if (!overflowX || overflowX === "visible") continue;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0) continue;
    boundsLeft = Math.max(boundsLeft, rect.left);
    boundsRight = Math.min(boundsRight, rect.right);
  }
  return { boundsLeft, boundsRight };
}
