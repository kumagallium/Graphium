// 縦横の目盛りを等しくする（1 単位あたりの長さを X・Y で揃える）。純関数のみ。
//
// 枠の幅・高さ(px)と、X・Y の表示範囲から、範囲の狭い方（1 単位あたりの長さが長い方）の
// 軸を、中央を保ったまま広げて揃える。縮めることはしない（データを切らないため）。
// 利用者が min/max を明示した軸は動かさない。

export type AxisExtent = { min: number; max: number };

/** 軸ごとの入力。min / max は利用者が明示した値（無ければ null）、data はデータの範囲 */
export type EqualAspectAxis = {
  min: number | null;
  max: number | null;
  data: AxisExtent | null;
};

/** データの範囲の両側に足す余白（範囲に対する割合）。端の点・誤差棒が枠に貼り付かないように */
export const EQUAL_ASPECT_PAD = 0.05;

/**
 * 軸の範囲。利用者が明示した端はそのまま、明示していない端はデータの端に余白を足す
 *（片側だけ明示された軸でも、反対の端を決めておかないと ECharts が丸めて縮尺がずれる）
 */
function resolveExtent(axis: EqualAspectAxis): AxisExtent | null {
  const lo = axis.min ?? axis.data?.min;
  const hi = axis.max ?? axis.data?.max;
  if (lo === undefined || hi === undefined || !Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
    return null;
  }
  const margin = (hi - lo) * EQUAL_ASPECT_PAD;
  return { min: axis.min ?? lo - margin, max: axis.max ?? hi + margin };
}

/**
 * 揃えたあとの軸の範囲。変える必要がない・変えられないときは null。
 * 返した軸だけ min/max を明示すればよい（空の軸は今のまま）。
 */
export function equalAspectRanges(input: {
  plot: { width: number; height: number };
  x: EqualAspectAxis;
  y: EqualAspectAxis;
}): { x?: AxisExtent; y?: AxisExtent } | null {
  const { plot, x, y } = input;
  if (!(plot.width > 0) || !(plot.height > 0)) return null;
  const xFixed = x.min !== null || x.max !== null;
  const yFixed = y.min !== null || y.max !== null;
  if (xFixed && yFixed) return null;
  // 動かさない軸は明示した範囲のまま、動かせる軸はデータの範囲に余白を足して基準にする
  const xe = resolveExtent(x);
  const ye = resolveExtent(y);
  if (!xe || !ye) return null;
  const xPerPx = (xe.max - xe.min) / plot.width;
  const yPerPx = (ye.max - ye.min) / plot.height;
  // 1px あたりの値が小さい軸 = 範囲が狭い軸を、大きい方に合わせて広げる
  if (Math.abs(xPerPx - yPerPx) <= 1e-12 * Math.max(xPerPx, yPerPx)) return null;
  const widenX = xPerPx < yPerPx;
  // 両端とも明示された軸は範囲をそのまま使う（返さない）。片側だけの軸は反対の端を足して返す
  const xFixedBoth = x.min !== null && x.max !== null;
  const yFixedBoth = y.min !== null && y.max !== null;
  if (widenX ? xFixed : yFixed) return null;
  const grow = (e: AxisExtent, size: number, perPx: number): AxisExtent => {
    const half = (perPx * size) / 2;
    const c = (e.min + e.max) / 2;
    return { min: c - half, max: c + half };
  };
  return widenX
    ? { x: grow(xe, plot.width, yPerPx), ...(yFixedBoth ? {} : { y: ye }) }
    : { y: grow(ye, plot.height, xPerPx), ...(xFixedBoth ? {} : { x: xe }) };
}
