// 筆跡をキャンバスに描く・PNG にする
//
// 線は「点と点の中点」を結ぶ 2 次曲線で描く（折れ線の角を丸める）。太さは筆圧で変えるので、
// 1 区間ごとに線を引き直す。書いている最中は増えた区間だけを描き足し、全体は引き直さない
// （引き直すと点が増えるほど遅くなり、ペンに線が付いてこなくなる）。

import { exportLayout, widthAt, type InkPoint, type InkStroke } from "./ink-model";

/** 紙の色。画面の明暗に関係なく白（書き出した画像はどの画面でも同じに見える） */
export const INK_PAPER_COLOR = "#ffffff";

type Ctx = CanvasRenderingContext2D;

const mid = (a: InkPoint, b: InkPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function drawDot(ctx: Ctx, stroke: InkStroke, pt: InkPoint) {
  ctx.fillStyle = stroke.color;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, widthAt(stroke.width, pt.p) / 2, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 筆跡の index 番目の点までの 1 区間を描く（index >= 1）。
 * 区間は「前の中点 → 点 index-1 を曲げ点に → 次の中点」。最初の区間だけは始点から引く
 */
function drawSegment(ctx: Ctx, stroke: InkStroke, index: number) {
  const pts = stroke.points;
  const prev = pts[index - 1];
  const cur = pts[index];
  const from = index >= 2 ? mid(pts[index - 2], prev) : prev;
  const to = mid(prev, cur);
  ctx.strokeStyle = stroke.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = widthAt(stroke.width, (prev.p + cur.p) / 2);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.quadraticCurveTo(prev.x, prev.y, to.x, to.y);
  ctx.stroke();
}

/** 最後の中点から終点までを閉じる（ペンを離したとき・全体を描くとき） */
function drawTail(ctx: Ctx, stroke: InkStroke) {
  const pts = stroke.points;
  if (pts.length < 2) return;
  const last = pts[pts.length - 1];
  const from = mid(pts[pts.length - 2], last);
  ctx.strokeStyle = stroke.color;
  ctx.lineCap = "round";
  ctx.lineWidth = widthAt(stroke.width, last.p);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

/**
 * 書いている最中の描き足し。fromIndex 番目以降の点までの区間を描く。
 * 最初の点（fromIndex = 0）は点として打つ（タップだけでも跡が残る）。
 *
 * 曲線は「最後の中点」までしか引けないので、そこからペン先までを直線で仮に埋める
 * （埋めないと、線がペン先より半区間ぶん遅れて付いてくる）。次の区間の曲線がその上に重なる。
 * 同じ色の重ね塗りなので、跡は残らない
 */
export function drawStrokeIncrement(ctx: Ctx, stroke: InkStroke, fromIndex: number) {
  const pts = stroke.points;
  if (pts.length === 0) return;
  if (fromIndex <= 0) drawDot(ctx, stroke, pts[0]);
  for (let i = Math.max(1, fromIndex); i < pts.length; i++) drawSegment(ctx, stroke, i);
  drawTail(ctx, stroke);
}

/** 筆跡 1 本を最後まで描く */
export function drawStroke(ctx: Ctx, stroke: InkStroke) {
  drawStrokeIncrement(ctx, stroke, 0);
  drawTail(ctx, stroke);
}

/** ペンを離したときの仕上げ（終点までの残りを描く） */
export function finishStroke(ctx: Ctx, stroke: InkStroke) {
  drawTail(ctx, stroke);
}

/** 書く面を紙の色で塗り、筆跡をぜんぶ描き直す（座標は CSS px。倍率は呼び出し側が ctx に掛けておく） */
export function redrawAll(ctx: Ctx, strokes: readonly InkStroke[], surface: { width: number; height: number }) {
  ctx.fillStyle = INK_PAPER_COLOR;
  ctx.fillRect(0, 0, surface.width, surface.height);
  for (const stroke of strokes) drawStroke(ctx, stroke);
}

/**
 * 筆跡を PNG にする。筆跡のまわりだけを切り出し、白い紙の上に描く。
 * 筆跡が無いとき・キャンバスが使えないときは null
 */
export async function strokesToPngBlob(
  strokes: readonly InkStroke[],
  surface: { width: number; height: number },
): Promise<{ blob: Blob; width: number; height: number; cssWidth: number } | null> {
  const layout = exportLayout(strokes, surface);
  if (!layout) return null;
  const canvas = document.createElement("canvas");
  canvas.width = layout.pixelWidth;
  canvas.height = layout.pixelHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = INK_PAPER_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(layout.scale, 0, 0, layout.scale, -layout.crop.x * layout.scale, -layout.crop.y * layout.scale);
  for (const stroke of strokes) drawStroke(ctx, stroke);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return null;
  return { blob, width: layout.pixelWidth, height: layout.pixelHeight, cssWidth: layout.crop.width };
}
