// 「グラフをクリックして置く」で、クリックした位置のデータ座標から目印を作る（純ロジック）
//
// 目印の値は軸の値を文字で持つ（chart-config の ChartMark.value）。軸の種類に合わせて文字にする:
// 数値の軸は適度な桁の数、時間の軸は日時の入力欄と同じ "YYYY-MM-DD HH:MM"、項目の軸は項目名。

import { formatDateTime } from "../../lib/format-datetime";
import { categoryIndexOf, type ChartCoord, type ChartPoint } from "./chart-annotations";
import { CHART_MARK_VALUE_MAX, stripControlChars, type ChartMark, type ChartMarkKind } from "./chart-config";

/** 項目名を、目印の値として保存・照合するときの形に整える（parseChartMarks の文字の扱いと同じ） */
export function normalizeMarkCategory(name: string): string {
  return stripControlChars(name).trim().slice(0, CHART_MARK_VALUE_MAX);
}

/** 目印の値（整えた項目名）に当たる、実際の項目名。無ければ null */
export function categoryForMarkValue(value: string, categories: readonly string[]): string | null {
  if (categories.includes(value)) return value;
  return categories.find((c) => normalizeMarkCategory(c) === value) ?? null;
}

/** 軸の種類（目印の値を文字にするために要る分だけ） */
export type MarkAxisInfo = {
  /** 項目の軸の項目名の並び。数値・時間の軸は null */
  categories: string[] | null;
  /** 時間の軸 */
  time: boolean;
};

/** 数を適度な桁の文字にする（浮動小数の誤差を落とす）。有限でなければ null */
export function formatMarkNumber(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  return String(Number(n.toPrecision(6)));
}

/** X のデータ座標を目印の値の文字にする。作れなければ null */
export function markValueFromX(x: ChartCoord, axis: MarkAxisInfo): string | null {
  if (typeof x === "object") {
    // 読み込みの関所（parseChartMarks）と同じ形に整えて保存する（開き直しても同じ値になるように）
    const v = normalizeMarkCategory(x.cat);
    return v === "" ? null : v;
  }
  if (axis.time) {
    const s = formatDateTime(x);
    return s === "" ? null : s;
  }
  return formatMarkNumber(x);
}

/** 縦の線・縦の帯は x、横は y の値を使う */
function valueOf(kind: ChartMarkKind, p: ChartPoint, axis: MarkAxisInfo): string | null {
  return kind.startsWith("x-") ? markValueFromX(p.x, axis) : formatMarkNumber(p.y);
}

/** X の目印が指す、同じ名前の何回目か（1 回目は持たない） */
const nthOf = (kind: ChartMarkKind, p: ChartPoint): number | undefined =>
  kind.startsWith("x-") && typeof p.x === "object" ? p.x.nth : undefined;

/** 帯の 2 点を小さい方から並べる（項目の軸は並び順、数値・時間は値の大小） */
function ordered(kind: ChartMarkKind, a: ChartPoint, b: ChartPoint, axis: MarkAxisInfo): [ChartPoint, ChartPoint] {
  const pos = (p: ChartPoint): number => {
    if (!kind.startsWith("x-")) return p.y;
    if (typeof p.x === "number") return p.x;
    const i = categoryIndexOf(axis.categories ?? [], p.x.cat, p.x.nth);
    return i + p.x.off;
  };
  return pos(a) <= pos(b) ? [a, b] : [b, a];
}

/**
 * クリック（線）・ドラッグ（帯）の位置から目印を作る。値にできない・帯の 2 点が同じ値のときは null。
 * panelIndex は枠が複数あるときだけ付ける
 */
export function placedMark(
  kind: ChartMarkKind,
  start: ChartPoint,
  end: ChartPoint | null,
  axis: MarkAxisInfo,
  panelIndex?: number
): ChartMark | null {
  const mark: ChartMark = { kind, value: "" };
  if (kind.endsWith("-band")) {
    if (!end) return null;
    const [a, b] = ordered(kind, start, end, axis);
    const from = valueOf(kind, a, axis);
    const to = valueOf(kind, b, axis);
    const [fromNth, toNth] = [nthOf(kind, a), nthOf(kind, b)];
    if (from === null || to === null || (from === to && fromNth === toNth)) return null;
    mark.value = from;
    mark.to = to;
    if (fromNth) mark.nth = fromNth;
    if (toNth) mark.toNth = toNth;
  } else {
    const v = valueOf(kind, start, axis);
    if (v === null) return null;
    mark.value = v;
    const nth = nthOf(kind, start);
    if (nth) mark.nth = nth;
  }
  if (panelIndex !== undefined) mark.panelIndex = panelIndex;
  return mark;
}
