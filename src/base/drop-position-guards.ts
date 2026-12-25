// ドロップ位置のフック（DropCursor の computeDropPosition）にかける守り
//
// BlockNote の「中に入れる」ドロップ（トグルの見出しの上に落とすと、その子になる）は、重ねている間に控えた
// 中身（掴まれたブロックの写し。id 付きで、関所を通る前の形）をそのまま入れ、「掴まれたブロック」を
// この文書から id で探して消す。ほかのエディタから運んだブロックでは、
//   - 同じ id のブロックがこの文書にあると、掴まれたのがそのブロックだと取り違えて消す
//   - 同じ id が無いと、空の一覧を消そうとして落ち、何も入らない（ドラッグ元は「運ばれた」と読んで元を消す）
//   - 入る中身は、出どころごとの関所（他人の中身・外の中身）を通らない
// BlockNote は、線が「中」の位置にあるときだけ「中に入れる」を選ぶ。このエディタで始まっていないドラッグでは、
// 線を「ブロックの間」に出す。落とした中身は、ProseMirror の既定の挿入（関所を通る）で前後に入る。

import type { DropCursorOptions } from "@blocknote/core/extensions";
import type { Fragment, Node as PMNode, Slice } from "prosemirror-model";

type ComputeDropPosition = NonNullable<
  NonNullable<DropCursorOptions["hooks"]>["computeDropPosition"]
>;
type ComputeDropPositionContext = Parameters<ComputeDropPosition>[0];

/**
 * ブロックのまとまりがそのまま入る、いちばん近い「ブロックの間」の位置。どこにも入らなければ null。
 *
 * ProseMirror が落とす位置を決める手順（prosemirror-transform の dropPoint）のうち、ブロックを丸ごと
 * 掴んだとき（開いていない切り出し）の 1 巡目と同じ決め方。線を出す位置と、実際に入る位置を揃える
 */
export function betweenBlocksPoint(doc: PMNode, pos: number, content: Fragment): number | null {
  const $pos = doc.resolve(pos);
  for (let d = $pos.depth; d >= 0; d--) {
    // その階層の子の、前半に重なっていれば前・後半なら後ろ
    const bias =
      d === $pos.depth ? 0 : $pos.pos <= ($pos.start(d + 1) + $pos.end(d + 1)) / 2 ? -1 : 1;
    const index = $pos.index(d) + (bias > 0 ? 1 : 0);
    if ($pos.node(d).canReplace(index, index, content)) {
      return bias === 0 ? $pos.pos : bias < 0 ? $pos.before(d + 1) : $pos.after(d + 1);
    }
  }
  return null;
}

/**
 * このエディタで始まっていないドラッグ（ほかのエディタ・ほかのページから運んだブロック）は、
 * ブロックの「中」ではなく間に入れる。startedHere は、いまのドラッグがこのエディタで始まったか
 */
export function withForeignBlocksBetween(
  inner: ComputeDropPosition,
  startedHere: () => boolean,
): ComputeDropPosition {
  return (ctx: ComputeDropPositionContext) => {
    const slice: Slice | undefined = (ctx.view as any).dragging?.slice;
    // 「中に入れる」になるのは、ブロックを丸ごと掴んだドラッグ（開いていない切り出し）だけ
    if (!slice || slice.openStart > 0 || startedHere()) return inner(ctx);
    const at = ctx.view.posAtCoords({ left: ctx.event.clientX, top: ctx.event.clientY });
    if (!at) return null;
    const doc = ctx.view.state.doc;
    const pos = betweenBlocksPoint(doc, at.pos, slice.content) ?? at.pos;
    const between = !doc.resolve(pos).parent.inlineContent;
    return inner({
      ...ctx,
      defaultPosition: { pos, orientation: between ? "block-horizontal" : "inline" },
    });
  };
}

/** 受け付けないドラッグ（取り込めないファイル）には、落ちる位置の線を出さない */
export function withRefusedDrops(
  inner: ComputeDropPosition,
  refuses: (ctx: ComputeDropPositionContext) => boolean,
): ComputeDropPosition {
  return (ctx: ComputeDropPositionContext) => (refuses(ctx) ? null : inner(ctx));
}
