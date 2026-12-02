// 誤差棒（縦のひげ）の描画データと ECharts の custom series（純関数のみ）
//
// 誤差は系列ごとに ± の対称な値を 1 列持つ。折れ線・散布図・積み上げでない棒の点に、
// 縦の線と両端の短い横線を描く。ECharts には標準の誤差棒が無いので custom series で描く。
// 凡例は legend.data に載せた名前だけを出すので載らない。ツールチップからは、系列の id の
// 接頭辞（ERROR_SERIES_ID_PREFIX）で見分けて除く（名前で見分けると、同じ名前の列を持つ
// 利用者の系列が消える。id は利用者の系列には付けない）。

/** 誤差の系列の id の接頭辞。ツールチップの対象外であることの目印 */
export const ERROR_SERIES_ID_PREFIX = "errbar:";

/** ひげの両端の短い横線の半分の長さ(px) */
export const ERROR_CAP_HALF_WIDTH = 4;

/** [x, y, 下端, 上端]。null の側のひげは描かない（両方 null の行は作らない） */
export type ErrorBarDatum = [number, number, number | null, number | null];

/**
 * 点と誤差から、ひげの描画データを作る。
 * - 誤差が数でない・負（null）の行は、ひげを描かない
 * - scale は系列の描画値に掛けた倍率（オフセット表示の規格化）。誤差も同じ倍率で縮める
 * - 対数軸のときは、下端が 0 以下なら下側のひげだけ描かない（点そのものが 0 以下なら全部描かない）
 * pairs は描画する点（添字が errors と対応する。カテゴリ軸で値が無い行は null）
 */
export function buildErrorBarData(
  pairs: Array<[number, number] | null>,
  errors: ReadonlyArray<number | null | undefined>,
  opts: { scale?: number; log?: boolean } = {}
): ErrorBarDatum[] {
  const scale = opts.scale !== undefined && Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1;
  const out: ErrorBarDatum[] = [];
  pairs.forEach((pair, i) => {
    const e = errors[i];
    if (!pair || typeof e !== "number" || !Number.isFinite(e) || e < 0) return;
    const [x, y] = pair;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (opts.log && y <= 0) return;
    const d = e * scale;
    // 端が有限でない側（倍率で桁あふれした等）は描かない
    const lo = y - d;
    const hi = y + d;
    const loOk = Number.isFinite(lo) && !(opts.log && lo <= 0);
    const hiOk = Number.isFinite(hi);
    if (!loOk && !hiOk) return;
    out.push([x, y, loOk ? lo : null, hiOk ? hi : null]);
  });
  return out;
}

/** 誤差棒の系列（ECharts の custom series）。軸の割り当ては呼び出し側が足す */
export function errorBarSeries(args: { id: string; color: string; data: ErrorBarDatum[] }) {
  const { id, color, data } = args;
  const half = ERROR_CAP_HALF_WIDTH;
  const line = (x1: number, y1: number, x2: number, y2: number) => ({
    type: "line" as const,
    shape: { x1, y1, x2, y2 },
    style: { stroke: color, lineWidth: 1, fill: "none" },
    silent: true,
  });
  return {
    id,
    name: id,
    type: "custom" as const,
    data,
    // 軸の自動範囲にひげの両端も含める（下端が null の行は読み飛ばされる）
    encode: { x: 0, y: [1, 2, 3] },
    silent: true,
    clip: true,
    animation: false,
    color,
    renderItem: (_params: unknown, api: any) => {
      const lo = Number(api.value(2));
      const hi = Number(api.value(3));
      const mid = api.coord([api.value(0), api.value(1)]);
      const children: any[] = [];
      if (Number.isFinite(hi)) {
        const top = api.coord([api.value(0), hi]);
        children.push(line(top[0], top[1], mid[0], mid[1]), line(top[0] - half, top[1], top[0] + half, top[1]));
      }
      if (Number.isFinite(lo)) {
        const bottom = api.coord([api.value(0), lo]);
        children.push(line(mid[0], mid[1], bottom[0], bottom[1]), line(bottom[0] - half, bottom[1], bottom[0] + half, bottom[1]));
      }
      return { type: "group" as const, children };
    },
  };
}
