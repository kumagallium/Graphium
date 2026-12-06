// 箱ひげ図の描画データと ECharts の custom series（純関数のみ）
//
// ECharts 標準の boxplot は外れ値を持てず（別の散布図を重ねると、系列を横に並べたときに
// 箱とずれる）、並べ方も内部の計算に任せることになる。誤差棒と同じく custom series で、
// 箱・ひげ・中央値・外れ値を 1 つの系列に描く。凡例・色・枠の割り当ては他の系列と同じ扱い。

import { escapeHtml } from "../../lib/escape-html";
import type { BoxStats } from "./chart-data";

/** データの 1 行の種類。箱か外れ値の点か */
export const BOX_ITEM = 0;
export const OUTLIER_ITEM = 1;

/**
 * [種類, カテゴリの添字, 下のひげ, Q1, 中央値, Q3, 上のひげ, n]。
 * 外れ値の点は 3〜7 番目をすべてその値で埋め、n は 0（軸の自動範囲は 2〜6 番目で決まる）
 */
export type BoxDatum = [number, number, number, number, number, number, number, number];

/** 箱の並び → 描画データ。null の箱（そのカテゴリに値が無い）は描かない */
export function buildBoxData(boxes: ReadonlyArray<BoxStats | null>): BoxDatum[] {
  const out: BoxDatum[] = [];
  boxes.forEach((b, j) => {
    if (!b) return;
    out.push([BOX_ITEM, j, b.low, b.q1, b.median, b.q3, b.high, b.n]);
    for (const v of b.outliers) out.push([OUTLIER_ITEM, j, v, v, v, v, v, 0]);
  });
  return out;
}

/** 1 つのカテゴリの帯のうち、箱を並べてよい幅の割合（残りはカテゴリ間の隙間） */
const BAND_USE = 0.7;
/** 並べた 1 枠のうち、箱そのものの幅の割合（残りは隣の系列との隙間） */
const BOX_IN_SLOT = 0.7;
/** 箱の幅の上限(px)。カテゴリが少ない図で箱が太くなりすぎないように */
const BOX_MAX_WIDTH = 56;
/** 外れ値の点の半径(px) */
const OUTLIER_RADIUS = 3;

/**
 * 帯の中心からの箱の中心のずれ(px)と、箱の幅(px)。slotCount 個を横に並べるうちの slot 番目
 */
export function boxSlotGeometry(bandWidth: number, slot: number, slotCount: number): { offset: number; width: number } {
  const count = Math.max(1, slotCount);
  const used = bandWidth * BAND_USE;
  const slotWidth = used / count;
  const width = Math.min(slotWidth * BOX_IN_SLOT, BOX_MAX_WIDTH);
  return { offset: -used / 2 + slotWidth * (slot + 0.5), width };
}

/** 箱ひげ図の系列（ECharts の custom series）。軸の割り当ては呼び出し側が足す */
export function boxPlotSeries(args: {
  name: string;
  color: string;
  data: BoxDatum[];
  /** 横に並べる箱のうち何番目か（グループの無い図は 0） */
  slot: number;
  /** 横に並べる箱の数（グループの無い図は 1） */
  slotCount: number;
}) {
  const { name, color, data, slot, slotCount } = args;
  const stroke = { stroke: color, lineWidth: 1.2, fill: "none" };
  const line = (x1: number, y1: number, x2: number, y2: number, width = 1.2) => ({
    type: "line" as const,
    shape: { x1, y1, x2, y2 },
    style: { ...stroke, lineWidth: width },
  });
  return {
    name,
    type: "custom" as const,
    data,
    // 軸の自動範囲に、ひげの両端と外れ値を含める
    encode: { x: 1, y: [2, 3, 4, 5, 6], tooltip: [2, 3, 4, 5, 6, 7] },
    clip: true,
    animation: false,
    color,
    renderItem: (_params: unknown, api: any) => {
      const kind = Number(api.value(0));
      const j = Number(api.value(1));
      const band = api.size([1, 0])[0] as number;
      const { offset, width } = boxSlotGeometry(band, slot, slotCount);
      const center = api.coord([j, api.value(4)]);
      const x = center[0] + offset;
      if (kind === OUTLIER_ITEM) {
        return {
          type: "circle" as const,
          shape: { cx: x, cy: center[1], r: OUTLIER_RADIUS },
          style: { stroke: color, lineWidth: 1, fill: "#ffffff" },
        };
      }
      const yOf = (dim: number) => api.coord([j, api.value(dim)])[1] as number;
      const low = yOf(2);
      const q1 = yOf(3);
      const med = center[1];
      const q3 = yOf(5);
      const high = yOf(6);
      const half = width / 2;
      const cap = width / 4;
      const top = Math.min(q1, q3);
      return {
        type: "group" as const,
        children: [
          // 箱（Q1〜Q3）。塗りは薄く、枠は系列の色
          {
            type: "rect" as const,
            shape: { x: x - half, y: top, width, height: Math.abs(q3 - q1) },
            style: { stroke: color, lineWidth: 1.2, fill: color, fillOpacity: 0.18 },
          },
          // 中央値は太い線
          line(x - half, med, x + half, med, 2),
          // ひげと端の短い横線
          line(x, q3, x, high),
          line(x - cap, high, x + cap, high),
          line(x, q1, x, low),
          line(x - cap, low, x + cap, low),
        ],
      };
    },
  };
}

/** 数値をツールチップ用に丸める（0.30000000000000004 のような桁を落とす） */
function round(v: number): string {
  return escapeHtml(Math.round(v * 1e6) / 1e6);
}

/** ツールチップの行の名前（画面の言語で渡す） */
export type BoxTooltipLabels = {
  upper: string;
  q3: string;
  median: string;
  q1: string;
  lower: string;
  outlier: string;
};

/** 箱ひげ図のツールチップ（item）。箱なら統計、外れ値なら値。HTML に入れる値はエスケープする */
export function boxTooltipFormatter(categories: string[], labels: BoxTooltipLabels) {
  return (params: any) => {
    const p = Array.isArray(params) ? params[0] : params;
    const v = p?.value;
    if (!Array.isArray(v)) return "";
    const head = `${escapeHtml(p.seriesName)} · ${escapeHtml(categories[Number(v[1])] ?? "")}`;
    if (Number(v[0]) === OUTLIER_ITEM) return `${head}<br/>${escapeHtml(labels.outlier)}: ${round(Number(v[2]))}`;
    const rows: Array<[string, string]> = [
      ["n", escapeHtml(Number(v[7]))],
      [labels.upper, round(Number(v[6]))],
      [labels.q3, round(Number(v[5]))],
      [labels.median, round(Number(v[4]))],
      [labels.q1, round(Number(v[3]))],
      [labels.lower, round(Number(v[2]))],
    ];
    return [head, ...rows.map(([k, n]) => `${escapeHtml(k)}: ${n}`)].join("<br/>");
  };
}
