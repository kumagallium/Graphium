// 縦の帯の名前の置き場所。
//
// 帯の名前は枠の上端に置く。図の幅が足りないと、近くの注釈の文字や縦線の名前と重なって読めない。
// 重なるかは軸の実際の範囲で決まる（ECharts が目盛りに合わせて広げる）ので、描いた後の位置で確かめ、
// ぶつかる名前と枠からはみ出す名前だけを動かす。上端のまま横へ少しずらし、それで避けられなければ
// 2 行に折って試し、それでもだめなら枠の下端へ移す（下端はデータの線と重なりやすい）。どちらでもない図は何も変えない。

import { textFontPx } from "../../features/image-annotations/geometry";
import {
  annotationGraphic,
  createProjection,
  type AnnotationPanel,
  type ChartAnnotation,
  type ConvertChart,
} from "./chart-annotations";

type Box = { left: number; right: number; top: number; bottom: number };
type Grid = { left: number; top: number; width: number; height: number };

/** 文字どうしがくっついて見えないための隙間(px) */
const GAP = 4;
/** ECharts が枠の内側の文字と縁の間に空ける距離(px) */
const INSIDE_DISTANCE = 5;
const LINE_HEIGHT = 1.2;
/** 横へずらしてよい距離（名前の幅に対する割合）。離れすぎると、どの帯の名前か分からなくなる */
const MAX_SHIFT_RATIO = 0.3;

const hits = (a: Box, b: Box): boolean =>
  a.left < b.right + GAP && b.left < a.right + GAP && a.top < b.bottom + GAP && b.top < a.bottom + GAP;

/** 下端に置く名前の見た目。データの線と重なっても読めるように、白で縁取る */
export const BOTTOM_BAND_LABEL = {
  position: "insideBottom",
  textBorderColor: "#fff",
  textBorderWidth: 3,
} as const;

/** 漢字・かな・ハングル（空白が無くても、字の間で折ってよい文字） */
const BREAKABLE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** 名前を真ん中あたりで 2 行に折る。折れる所が無い（空白の無い英単語など）・短すぎるなら null */
export function inTwoLines(text: string): string | null {
  if (text.includes("\n")) return null;
  const chars = [...text];
  const middle = chars.length / 2;
  const spaces = chars.flatMap((c, i) => (c === " " && i > 0 && i < chars.length - 1 ? [i] : []));
  if (spaces.length > 0) {
    const at = spaces.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a));
    return `${chars.slice(0, at).join("")}\n${chars.slice(at + 1).join("")}`;
  }
  const at = Math.ceil(middle);
  if (chars.length < 6 || !BREAKABLE.test(chars[at - 1]) || !BREAKABLE.test(chars[at])) return null;
  return `${chars.slice(0, at).join("")}\n${chars.slice(at).join("")}`;
}

const inside = (box: Box, grid: Grid): boolean => box.left >= grid.left && box.right <= grid.left + grid.width;

/** ぶつからず枠に収まる位置までの、いちばん短い横のずれ。枠の中に収まる所が無ければ null */
function clearShift(box: Box, taken: readonly Box[], grid: Grid): number | null {
  const max = (box.right - box.left) * MAX_SHIFT_RATIO;
  const moved = (dx: number): Box => ({ ...box, left: box.left + dx, right: box.right + dx });
  const shifts = [
    0,
    Math.ceil(grid.left - box.left),
    Math.floor(grid.left + grid.width - box.right),
    ...taken.flatMap((t) => [Math.ceil(t.right + GAP - box.left), Math.floor(t.left - GAP - box.right)]),
  ]
    .filter((dx) => {
      const m = moved(dx);
      return (
        Math.abs(dx) <= max &&
        inside(m, grid) &&
        !taken.some((t) => hits(m, t))
      );
    });
  return shifts.length > 0 ? shifts.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)) : null;
}

/**
 * 描き終えた図を見て、上端でぶつかる帯の名前を動かした series を返す。直す物が無ければ null
 */
export function seriesWithPlacedBandLabels(args: {
  chart: ConvertChart;
  /** 描き終えた枠（無ければ割り付けの枠） */
  grids: ReadonlyArray<Grid | null>;
  panels: readonly AnnotationPanel[];
  annotations: readonly ChartAnnotation[];
  series: readonly any[];
  /** 目印を載せた系列の id の頭。続きは「枠の番号-軸の側」 */
  markIdPrefix: string;
  measure: (text: string, fontSize: number) => number;
}): any[] | null {
  const { chart, grids, panels, annotations, series, markIdPrefix, measure } = args;
  let changed = false;
  const next = series.map((s) => {
    const id = String(s?.id ?? "");
    const areas = s?.markArea?.data as any[] | undefined;
    if (!areas || !id.startsWith(markIdPrefix)) return s;
    if (!areas.some(([from]) => from.label?.show && from.label.position === "insideTop")) return s;
    const p = parseInt(id.slice(markIdPrefix.length), 10);
    const panel = panels[p];
    const grid = grids[p] ?? panel?.grid;
    if (!panel || !grid) return s;
    const toX = (v: unknown): number | null => {
      const r = chart.convertToPixel({ xAxisIndex: panel.xAxisIndex }, v);
      const n = Array.isArray(r) ? r[0] : r;
      return typeof n === "number" && Number.isFinite(n)
        ? Math.max(grid.left, Math.min(grid.left + grid.width, n))
        : null;
    };

    const taken: Box[] = [];
    const project = createProjection(chart, { ...panel, grid });
    for (const a of annotations) {
      if (a.kind !== "text" || (a.panelIndex ?? 0) !== p) continue;
      const g = annotationGraphic(a, project.toPx, grid.width, "") as { x: number; y: number } | null;
      if (!g) continue;
      const fs = textFontPx(a.size, grid.width);
      const lines = a.text.split("\n");
      taken.push({
        left: g.x,
        right: g.x + Math.max(...lines.map((line) => measure(line, fs))) + (a.box ? fs * 0.6 : 0),
        top: g.y,
        bottom: g.y + lines.length * fs * LINE_HEIGHT,
      });
    }
    for (const line of (s.markLine?.data ?? []) as any[]) {
      const x = line.label?.show && "xAxis" in line ? toX(line.xAxis) : null;
      if (x === null) continue;
      const w = measure(line.label.formatter(), line.label.fontSize) + 4;
      const left = line.label.align === "right" ? x - w : x;
      taken.push({
        left,
        right: left + w,
        top: grid.top,
        bottom: grid.top + 4 + line.label.fontSize * LINE_HEIGHT,
      });
    }

    let moved = false;
    const data = areas.map((area) => {
      const [from, to] = area;
      if (!from.label?.show || from.label.position !== "insideTop") return area;
      const a = toX(from.xAxis);
      const b = toX(to.xAxis);
      if (a === null || b === null) return area;
      const center = (a + b) / 2;
      const boxOf = (label: string): Box => {
        const lines = label.split("\n");
        const half = Math.max(...lines.map((line) => measure(line, from.label.fontSize))) / 2;
        return {
          left: center - half,
          right: center + half,
          top: grid.top + INSIDE_DISTANCE,
          bottom: grid.top + INSIDE_DISTANCE + lines.length * from.label.fontSize * LINE_HEIGHT,
        };
      };
      const box = boxOf(from.label.formatter());
      if (inside(box, grid) && !taken.some((other) => hits(box, other))) {
        taken.push(box);
        return area;
      }
      moved = true;
      const dx = clearShift(box, taken, grid);
      if (dx !== null) {
        taken.push({ ...box, left: box.left + dx, right: box.right + dx });
        return [{ ...from, label: { ...from.label, offset: [dx, 0] } }, to];
      }
      const folded = inTwoLines(from.label.formatter());
      if (folded !== null) {
        const small = boxOf(folded);
        const shift = clearShift(small, taken, grid);
        if (shift !== null) {
          taken.push({ ...small, left: small.left + shift, right: small.right + shift });
          const label = {
            ...from.label,
            formatter: () => folded,
            align: "center",
            lineHeight: from.label.fontSize * LINE_HEIGHT,
            offset: [shift, 0],
          };
          return [{ ...from, label }, to];
        }
      }
      // 長い名前は、図の幅の中で折り返す
      const width = Math.round(grid.width * 0.6);
      return [{ ...from, label: { ...from.label, ...BOTTOM_BAND_LABEL, width, overflow: "break" } }, to];
    });
    if (!moved) return s;
    changed = true;
    return { ...s, markArea: { ...s.markArea, data } };
  });
  return changed ? next : null;
}
