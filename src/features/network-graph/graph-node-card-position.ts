// 最大化した近接グラフで、ノードのそばに出す小さなカードの位置。
// ノードの画面位置（コンテナ内の座標）の右下に置き、右・下にはみ出すときは左・上へ寄せる。
// 大きさは変えない（コンテナより大きいときは左上を揃える）。

export type CardPosition = { left: number; top: number };

export function placeNodeCard(
  anchor: { x: number; y: number },
  card: { width: number; height: number },
  container: { width: number; height: number },
  opts: { gap?: number; margin?: number } = {},
): CardPosition {
  const gap = opts.gap ?? 14;
  const margin = opts.margin ?? 8;
  let left = anchor.x + gap;
  let top = anchor.y + gap;
  // 右にはみ出すなら、ノードの左側へ
  if (left + card.width > container.width - margin) left = anchor.x - gap - card.width;
  // 下にはみ出すなら、ノードの上側へ
  if (top + card.height > container.height - margin) top = anchor.y - gap - card.height;
  // 反対側でも収まらないとき（小さな画面）は端に押し戻す
  const maxLeft = container.width - margin - card.width;
  const maxTop = container.height - margin - card.height;
  left = Math.max(margin, Math.min(left, maxLeft));
  top = Math.max(margin, Math.min(top, maxTop));
  // 押し戻しの結果、コンテナより大きいときは始まり側を揃える
  if (maxLeft < margin) left = margin;
  if (maxTop < margin) top = margin;
  return { left, top };
}
