// チャートの注釈（データ座標の文字・矢印・四角・円）
//
// 画像の注釈（features/image-annotations）と同じ見た目・同じ操作で描くが、座標だけは
// 図の上の位置（比率）ではなく「データ座標」で持つ。軸の範囲を変えても、注釈は
// 指したデータの位置に付いてくる（ピークを指す矢印が、ずらした軸の上でもピークを指す）。
//
// このファイルは ECharts に触れない純ロジックだけ:
// - 型と読み込みの関所（parseChartAnnotations）
// - データ座標 ↔ 画面の位置の変換（軸の実装は ChartProjection の向こう側）
// - 注釈 ↔ 画像注釈の部品が使う比率の形の変換
// - 表示用の custom series（renderItem は座標変換の関数を受け取るだけの純関数）
//
// 制約: Y は左の軸で読む（右の Y 軸には対応しない）。色・太さ・矢印の頭などの許可リストと
// 描画の式は画像の注釈のもの（geometry.ts）を使い、二重に持たない。

import {
  ANNOTATION_COLORS,
  DEFAULT_ANNOTATION_COLOR,
  MAX_ANNOTATIONS,
  MAX_TEXT_LENGTH,
  MAX_TEXT_LINES,
  PALETTE,
  TEXT_BOX_PAD_X,
  TEXT_BOX_PAD_Y,
  TINT_OPACITY,
  arrowParts,
  strokePx,
  strokeProps,
  textColorOnBox,
  textFontPx,
} from "../../features/image-annotations/geometry";
import type {
  AnnotationColor,
  ArrowHead,
  ImageAnnotation,
  ShapeFill,
  StrokeDash,
  StrokeWeight,
  TextBox,
} from "../../features/image-annotations/types";
import { ownSet } from "../../lib/own-table";
import { approxTextWidth } from "./chart-layout";

// ── 型 ──────────────────────────────────────────────────────────

/**
 * 軸上の位置。数値・対数・時間の軸は数値（時間は ms）。項目の軸は項目名と、
 * 項目の帯の中での位置 off（-0.5〜0.5。0 が帯の中央）
 */
/** 項目の軸の位置。nth は同じ名前の項目が並ぶときの何回目か（2 以上のときだけ持つ） */
export type ChartCoord = number | { cat: string; off: number; nth?: number };

export type ChartPoint = { x: ChartCoord; y: number };

type Base = {
  id: string;
  color: AnnotationColor;
  /** どの枠に描くか（0 起点）。省略は 0 番の枠。Y は左の軸で読む */
  panelIndex?: number;
};

export type ChartTextAnnotation = Base & {
  kind: "text";
  at: ChartPoint;
  text: string;
  size: "s" | "m" | "l";
  box?: TextBox;
};

export type ChartArrowAnnotation = Base & {
  kind: "arrow";
  from: ChartPoint;
  to: ChartPoint;
  head?: ArrowHead;
  weight?: StrokeWeight;
  dash?: StrokeDash;
};

/** 四角・円は対角の 2 点で持つ */
export type ChartShapeAnnotation = Base & {
  kind: "rect" | "ellipse";
  from: ChartPoint;
  to: ChartPoint;
  fill?: ShapeFill;
  weight?: StrokeWeight;
  dash?: StrokeDash;
};

export type ChartAnnotation = ChartTextAnnotation | ChartArrowAnnotation | ChartShapeAnnotation;

/** 項目の名前の長さの上限 */
export const CHART_ANNOTATION_CAT_MAX = 200;
/** 枠の番号の上限（目印の panelIndex と同じ） */
const PANEL_INDEX_LIMIT = 16;

/** 注釈の系列の id の接頭辞。ツールチップの対象外であることの目印（誤差のひげ・目印と同じ流儀） */
export const ANNOTATION_SERIES_ID_PREFIX = "annotations:";

// ── 読み込みの関所 ───────────────────────────────────────────────

const own = (o: Record<string, unknown>, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined;

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function parsePoint(raw: unknown): ChartPoint | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const y = finite(own(r, "y"));
  if (y === null) return null;
  const xr = own(r, "x");
  const xn = finite(xr);
  if (xn !== null) return { x: xn, y };
  if (typeof xr === "object" && xr !== null && !Array.isArray(xr)) {
    const c = xr as Record<string, unknown>;
    const cat = own(c, "cat");
    const off = finite(own(c, "off"));
    if (typeof cat !== "string" || cat === "" || off === null) return null;
    const nth = finite(own(c, "nth"));
    return {
      x: {
        cat: cat.slice(0, CHART_ANNOTATION_CAT_MAX),
        off: Math.min(0.5, Math.max(-0.5, off)),
        ...(nth !== null && Number.isInteger(nth) && nth >= 2 ? { nth } : {}),
      },
      y,
    };
  }
  return null;
}

/**
 * 保存データ・共有ノート・AI の提案から来た注釈を読む関所（画像の sanitizeAnnotations と同じ方針）。
 * 形の違う要素は捨て、未知の色は既定の色、許可リスト外の太さ・頭・破線・塗り・箱は項目ごと落とす。
 * id が無い・重なる要素には並び順から決まる id を振る（開くたびに保存の形が変わらないように）。
 * 例外は投げない。上限 MAX_ANNOTATIONS 件
 */
export function parseChartAnnotations(input: unknown): ChartAnnotation[] {
  if (!Array.isArray(input)) return [];
  const out: ChartAnnotation[] = [];
  const seen = new Set<string>();
  const fallbackId = (index: number): string => {
    let candidate = `ann-r${index}`;
    let n = 0;
    while (seen.has(candidate)) candidate = `ann-r${index}-${++n}`;
    return candidate;
  };
  let index = -1;
  for (const raw of Array.from(input as unknown[])) {
    index += 1;
    if (out.length >= MAX_ANNOTATIONS) break;
    try {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
      const r = raw as Record<string, unknown>;
      const rawId = own(r, "id");
      let id = typeof rawId === "string" && rawId.length > 0 && rawId.length <= 100 ? rawId : "";
      if (!id || seen.has(id)) id = fallbackId(index);
      const rawColor = own(r, "color");
      const color: AnnotationColor = ANNOTATION_COLORS.includes(rawColor as AnnotationColor)
        ? (rawColor as AnnotationColor)
        : DEFAULT_ANNOTATION_COLOR;
      const pi = finite(own(r, "panelIndex"));
      // 0 番の枠は省略が正（保存の形を 1 通りにする）
      const panel = pi !== null && pi >= 1 && pi < PANEL_INDEX_LIMIT ? { panelIndex: Math.floor(pi) } : {};
      const kind = own(r, "kind");
      // strokeProps などは r のプロトタイプ経由の値を読まないよう、own の値だけの写しを渡す
      const safe: Record<string, unknown> = {};
      for (const k of ["weight", "dash", "head", "fill", "box", "size", "text"]) ownSet(safe, k, own(r, k));
      if (kind === "text") {
        const at = parsePoint(own(r, "at"));
        const rawText = safe.text;
        if (!at || typeof rawText !== "string") continue;
        const text = rawText.slice(0, MAX_TEXT_LENGTH).split("\n").slice(0, MAX_TEXT_LINES).join("\n");
        if (text.trim().length === 0) continue;
        const size = safe.size === "s" || safe.size === "l" ? safe.size : "m";
        const box = safe.box === "white" || safe.box === "black" ? safe.box : undefined;
        out.push({ id, color, kind: "text", at, text, size, ...(box ? { box } : {}), ...panel });
      } else if (kind === "arrow") {
        const from = parsePoint(own(r, "from"));
        const to = parsePoint(own(r, "to"));
        if (!from || !to) continue;
        out.push({
          id,
          color,
          kind: "arrow",
          from,
          to,
          ...(safe.head === "both" || safe.head === "none" ? { head: safe.head as ArrowHead } : {}),
          ...strokeProps(safe),
          ...panel,
        });
      } else if (kind === "rect" || kind === "ellipse") {
        const from = parsePoint(own(r, "from"));
        const to = parsePoint(own(r, "to"));
        if (!from || !to) continue;
        out.push({
          id,
          color,
          kind,
          from,
          to,
          ...(safe.fill === "tint" || safe.fill === "solid" ? { fill: safe.fill as ShapeFill } : {}),
          ...strokeProps(safe),
          ...panel,
        });
      } else {
        continue;
      }
      seen.add(id);
    } catch {
      // 想定外の形は捨てる
    }
  }
  return out;
}

// ── AI の提案から受ける（消毒して、落ちたものを報告する） ──────────────────

/** AI の提案 1 回で受ける注釈の件数の上限（チャットの道具・MCP とも。受け取り待ちのファイルの大きさにも収まる数） */
export const OFFERED_ANNOTATIONS_MAX = 50;

/** AI に返す「落ちたもの」の報告の上限（長い提案で応答を膨らませない） */
const SANITIZE_NOTES_MAX = 10;

/** AI が書いた項目名を、AI に返す文に入れても崩れない短い形にする */
const safeKey = (k: string): string => k.replace(/[^A-Za-z0-9_.-]/g, "?").slice(0, 40);

/**
 * 提案の注釈（AI の出力。信頼しない入力）を読む。文字列の JSON も受ける。
 * 読み込みの関所（parseChartAnnotations）と同じ規則で消毒し、「落ちたもの」を報告として一緒に返す:
 * - 読めない要素（種類・座標・文字が不正）は要素ごと落ちる
 * - 読めた要素でも、許可リスト外の項目・未知の色・範囲外の枠の番号は落ちる（黙って別の値にしない）
 * - 読めた要素が MAX_ANNOTATIONS 件に達したら、それより後ろは採らない（採る範囲と報告を揃える）
 * 配列でないもの・渡された件数が OFFERED_ANNOTATIONS_MAX を超えるものはエラー（黙って切らない）。
 * 空配列は「全部消す」の意味で通す
 */
export function sanitizeOfferedAnnotations(
  input: unknown,
): { ok: true; annotations: ChartAnnotation[]; notes: string[] } | { ok: false; error: string } {
  let raw: unknown = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: "annotations is not valid JSON." };
    }
  }
  if (!Array.isArray(raw)) return { ok: false, error: "annotations must be an array (an empty array removes all annotations)." };
  if (raw.length > OFFERED_ANNOTATIONS_MAX) {
    return { ok: false, error: `annotations: at most ${OFFERED_ANNOTATIONS_MAX} items per suggestion (got ${raw.length}). Keep the ones that matter most.` };
  }
  const notes: string[] = [];
  const note = (s: string) => {
    if (notes.length < SANITIZE_NOTES_MAX) notes.push(s);
  };
  let keptCount = 0;
  let leftOut = 0;
  raw.forEach((item, i) => {
    // 読めた要素が上限に達したら、後ろは採らない（parseChartAnnotations と同じ数え方）
    if (keptCount >= MAX_ANNOTATIONS) {
      leftOut += 1;
      return;
    }
    const one = parseChartAnnotations([item]);
    if (one.length === 0) {
      note(`annotations[${i}] was dropped (needs kind text/arrow/rect/ellipse, finite coordinates, and non-empty text for text)`);
      return;
    }
    keptCount += 1;
    const kept = one[0] as unknown as Record<string, unknown>;
    const src = item as Record<string, unknown>;
    const lost: string[] = [];
    for (const key of Object.keys(src)) {
      const v = src[key];
      if (key === "id" || v === undefined) continue;
      if (key === "color") {
        if (!ANNOTATION_COLORS.includes(v as AnnotationColor)) lost.push("color");
      } else if (key === "panelIndex") {
        // 0 番の枠は省略が正（保存の形）なので、0 は落ちたことにしない
        if (!Object.prototype.hasOwnProperty.call(kept, key) && v !== 0) lost.push("panelIndex");
      } else if (key === "size") {
        if (kept.kind === "text" && kept.size !== v) lost.push("size");
      } else if (!Object.prototype.hasOwnProperty.call(kept, key)) {
        lost.push(safeKey(key));
      }
    }
    if (lost.length > 0) note(`annotations[${i}]: ${lost.join(", ")} not supported or invalid, so it was left out`);
  });
  if (leftOut > 0) note(`annotations: only the first ${MAX_ANNOTATIONS} readable items are kept (${leftOut} later items left out)`);
  return { ok: true, annotations: parseChartAnnotations(raw), notes };
}

// ── 軸上の位置 ───────────────────────────────────────────────────

/** 項目名の並びから nth 回目（既定は 1 回目）の index を引く。無ければ -1 */
export function categoryIndexOf(categories: readonly string[], name: string, nth = 1): number {
  // 保存では項目名をそのまま書き、読み込みの関所で CHART_ANNOTATION_CAT_MAX 字に切る。
  // 長い項目名も、切った形どうしで比べて見つける（切っていない名前との照合で外れないように）
  let same = (c: string) => c === name;
  if (!categories.includes(name)) {
    if (name.length < CHART_ANNOTATION_CAT_MAX) return -1;
    same = (c) => c.length > CHART_ANNOTATION_CAT_MAX && c.slice(0, CHART_ANNOTATION_CAT_MAX) === name;
  }
  let i = categories.findIndex(same);
  for (let n = 1; n < nth && i >= 0; n++) i = categories.findIndex((c, j) => j > i && same(c));
  return i;
}

/** index の項目が、同じ名前の何回目か（1 起点） */
export function categoryNthAt(categories: readonly string[], index: number): number {
  let n = 0;
  for (let i = 0; i <= index; i++) if (categories[i] === categories[index]) n++;
  return n;
}

/**
 * 画面の位置を、枠の周りの一定の範囲に収める。関所は有限な値をすべて通すので、
 * 1e29 のような値は軸の範囲の外の、とても遠い位置になる。そのまま破線にすると、
 * 描画が極端に長いパスを分割することになる。枠の外の部分はどのみち切り取られて見えない
 */
export const ANNOTATION_PX_MARGIN = 4;
export function clampToPanel(v: number, start: number, size: number): number {
  const m = Math.max(1, size) * ANNOTATION_PX_MARGIN;
  return Math.min(start + size + m, Math.max(start - m, v));
}

/**
 * 軸上の位置を、ECharts の軸が受け取る値にする。
 * 項目の軸は「項目の index + off」（帯の中の位置）。項目名が無い・軸の種類と合わない位置は null
 * （描かない）。数値の軸は数値そのまま
 */
export function coordToAxisValue(coord: ChartCoord, categories: readonly string[] | null): number | null {
  if (categories) {
    if (typeof coord === "number") return null;
    const i = categoryIndexOf(categories, coord.cat, coord.nth);
    return i < 0 ? null : i + coord.off;
  }
  return typeof coord === "number" && Number.isFinite(coord) ? coord : null;
}

/**
 * 項目の軸の値（index の実数。帯の中の位置を含む）から、最も近い項目名と帯の中の位置を求める。
 * 項目が無ければ null。範囲外は端の項目の帯の縁に寄せる
 */
export function axisValueToCategoryCoord(
  value: number,
  categories: readonly string[],
): { cat: string; off: number; nth?: number } | null {
  if (categories.length === 0 || !Number.isFinite(value)) return null;
  const i = Math.min(categories.length - 1, Math.max(0, Math.round(value)));
  const off = Math.min(0.5, Math.max(-0.5, value - i));
  const nth = categoryNthAt(categories, i);
  return { cat: categories[i], off, ...(nth > 1 ? { nth } : {}) };
}

/**
 * 項目の軸の値（index の実数。帯の中の位置を含む）の画面上の位置（px）。
 * ECharts の座標変換は項目の軸で小数の位置を最も近い項目に丸めてしまうので、整数の項目の中央
 * （p0 = index 0、p1 = 最後の項目）だけを ECharts に聞き、間は自前で線形に補う（軸の反転も 2 点の向きで分かる）。
 * 項目が 1 つだけのときは帯が枠いっぱいなので、枠の幅（span）を帯の幅とする
 */
export function categoryValueToPx(value: number, count: number, p0: number, p1: number, span: number): number {
  return count > 1 ? p0 + (value * (p1 - p0)) / (count - 1) : p0 + value * span;
}

/**
 * 項目の軸の画面上の位置（px）から、項目の index（実数）を求める（categoryValueToPx の逆）。
 * p0 = index 0 の中央の px、p1 = 最後の項目の中央の px（軸の反転も、この 2 点の向きで分かる）。
 * 項目が 1 つだけのときは帯が枠いっぱいなので、枠の幅（span）で割る
 */
export function pxToCategoryValue(px: number, count: number, p0: number, p1: number, span: number): number {
  if (count <= 1) return span > 0 ? (px - p0) / span : 0;
  const step = (p1 - p0) / (count - 1);
  return step === 0 ? 0 : (px - p0) / step;
}

// ── 画面の位置との変換 ────────────────────────────────────────────

/** プロット枠（px。チャート要素の左上が原点） */
export type PlotRect = { left: number; top: number; width: number; height: number };

/** 注釈を描く枠 1 つぶんの情報（buildChart が組んだ option から読む） */
export type AnnotationPanel = {
  xAxisIndex: number;
  yAxisIndex: number;
  grid: PlotRect;
  /** 項目の軸のときの項目名の並び。数値・時間の軸は null */
  categories: string[] | null;
  xLog: boolean;
  yLog: boolean;
  /** X が時間の軸（目印を置くときの値の書き方に使う）。省略は時間でない */
  xTime?: boolean;
};

/** データ座標 ↔ チャート要素上の px。軸（対数・反転・範囲）の実装は ECharts の向こう側 */
export type ChartProjection = {
  /** 描けない（項目名が無い・対数軸で 0 以下・有限でない）ときは null */
  toPx(p: ChartPoint): { x: number; y: number } | null;
  fromPx(x: number, y: number): ChartPoint | null;
};

/** ECharts のインスタンスのうち、変換に使う 2 つだけ */
export type ConvertChart = {
  convertToPixel(finder: Record<string, number>, value: unknown): number | number[] | undefined;
  convertFromPixel(finder: Record<string, number>, value: unknown): number | number[] | undefined;
};

/** ECharts のインスタンスから、枠の変換を作る */
export function createProjection(chart: ConvertChart, panel: AnnotationPanel): ChartProjection {
  const finder = { xAxisIndex: panel.xAxisIndex, yAxisIndex: panel.yAxisIndex };
  const cats = panel.categories;
  const both = (v: unknown): [number, number] | null => {
    if (!Array.isArray(v) || v.length < 2) return null;
    const [a, b] = v as number[];
    return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
  };
  const single = (v: unknown): number | null => {
    const n = Array.isArray(v) ? v[0] : v;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  };
  return {
    toPx(p) {
      const vx = coordToAxisValue(p.x, cats);
      if (vx === null || !Number.isFinite(p.y)) return null;
      if ((!cats && panel.xLog && vx <= 0) || (panel.yLog && p.y <= 0)) return null;
      if (cats) {
        const n = cats.length;
        const p0 = single(chart.convertToPixel({ xAxisIndex: panel.xAxisIndex }, 0));
        const p1 = n > 1 ? single(chart.convertToPixel({ xAxisIndex: panel.xAxisIndex }, n - 1)) : p0;
        const y = single(chart.convertToPixel({ yAxisIndex: panel.yAxisIndex }, p.y));
        return p0 === null || p1 === null || y === null
          ? null
          : {
              x: clampToPanel(categoryValueToPx(vx, n, p0, p1, panel.grid.width), panel.grid.left, panel.grid.width),
              y: clampToPanel(y, panel.grid.top, panel.grid.height),
            };
      }
      const r = both(chart.convertToPixel(finder, [vx, p.y]));
      return r
        ? { x: clampToPanel(r[0], panel.grid.left, panel.grid.width), y: clampToPanel(r[1], panel.grid.top, panel.grid.height) }
        : null;
    },
    fromPx(x, y) {
      // 項目の軸は ECharts の戻りが項目に丸められて帯の中の位置を失うので、自前の線形で戻す
      let xv: number | null;
      if (cats) {
        const n = cats.length;
        const p0 = single(chart.convertToPixel({ xAxisIndex: panel.xAxisIndex }, 0));
        const p1 = n > 1 ? single(chart.convertToPixel({ xAxisIndex: panel.xAxisIndex }, n - 1)) : p0;
        xv = p0 === null || p1 === null ? null : pxToCategoryValue(x, n, p0, p1, panel.grid.width);
      } else {
        xv = single(chart.convertFromPixel({ xAxisIndex: panel.xAxisIndex }, x));
      }
      const yv = single(chart.convertFromPixel({ yAxisIndex: panel.yAxisIndex }, y));
      if (xv === null || yv === null) return null;
      if (cats) {
        const c = axisValueToCategoryCoord(xv, cats);
        return c ? { x: c, y: yv } : null;
      }
      return { x: xv, y: yv };
    },
  };
}

// ── 画像の注釈の部品との行き来（比率） ─────────────────────────────

const panelOf = (a: ChartAnnotation): number => a.panelIndex ?? 0;

/** 枠 p に属する注釈 */
export function annotationsOfPanel(list: readonly ChartAnnotation[], p: number): ChartAnnotation[] {
  return list.filter((a) => panelOf(a) === p);
}

type Ratio = { x: number; y: number };

function toRatio(proj: ChartProjection, grid: PlotRect, p: ChartPoint): Ratio | null {
  const px = proj.toPx(p);
  if (!px || grid.width <= 0 || grid.height <= 0) return null;
  return { x: (px.x - grid.left) / grid.width, y: (px.y - grid.top) / grid.height };
}

/** 注釈 1 件を、画像の注釈の部品が使う比率の形（枠に対する 0〜1）にする。描けないものは null */
export function annotationToItem(a: ChartAnnotation, proj: ChartProjection, grid: PlotRect): ImageAnnotation | null {
  if (a.kind === "text") {
    const r = toRatio(proj, grid, a.at);
    if (!r) return null;
    return { id: a.id, color: a.color, kind: "text", x: r.x, y: r.y, text: a.text, size: a.size, ...(a.box ? { box: a.box } : {}) };
  }
  const f = toRatio(proj, grid, a.from);
  const t = toRatio(proj, grid, a.to);
  if (!f || !t) return null;
  if (a.kind === "arrow") {
    return {
      id: a.id,
      color: a.color,
      kind: "arrow",
      x1: f.x,
      y1: f.y,
      x2: t.x,
      y2: t.y,
      ...(a.head ? { head: a.head } : {}),
      ...(a.weight ? { weight: a.weight } : {}),
      ...(a.dash ? { dash: a.dash } : {}),
    };
  }
  const x = Math.min(f.x, t.x);
  const y = Math.min(f.y, t.y);
  return {
    id: a.id,
    color: a.color,
    kind: a.kind,
    x,
    y,
    w: Math.abs(t.x - f.x),
    h: Math.abs(t.y - f.y),
    ...(a.fill ? { fill: a.fill } : {}),
    ...(a.weight ? { weight: a.weight } : {}),
    ...(a.dash ? { dash: a.dash } : {}),
  };
}

/** 枠の外に完全に出ているか（部品の枠は 0〜1 なので、出ているものは触れない = 別に保っておく） */
function isOutside(item: ImageAnnotation): boolean {
  const [x0, y0, x1, y1] =
    item.kind === "text" || item.kind === "scalebar"
      ? [item.x, item.y, item.x, item.y]
      : item.kind === "arrow"
        ? [Math.min(item.x1, item.x2), Math.min(item.y1, item.y2), Math.max(item.x1, item.x2), Math.max(item.y1, item.y2)]
        : [item.x, item.y, item.x + item.w, item.y + item.h];
  return x1 < 0 || x0 > 1 || y1 < 0 || y0 > 1;
}

/**
 * 枠 p の注釈を、部品に渡す比率の形にする。描けないもの（項目名が無い・対数軸で 0 以下・枠の外）は
 * hidden に分け、保存のときにそのまま残す（部品が知らないものを消さない）
 */
export function annotationsToItems(
  list: readonly ChartAnnotation[],
  p: number,
  proj: ChartProjection,
  grid: PlotRect,
): { items: ImageAnnotation[]; hidden: ChartAnnotation[] } {
  const items: ImageAnnotation[] = [];
  const hidden: ChartAnnotation[] = [];
  for (const a of annotationsOfPanel(list, p)) {
    const item = annotationToItem(a, proj, grid);
    if (!item || isOutside(item)) hidden.push(a);
    else items.push(item);
  }
  return { items, hidden };
}

function fromRatio(proj: ChartProjection, grid: PlotRect, x: number, y: number): ChartPoint | null {
  return proj.fromPx(grid.left + x * grid.width, grid.top + y * grid.height);
}

/** 部品の比率の注釈 1 件を、データ座標の注釈にする。変換できなければ null */
export function itemToAnnotation(item: ImageAnnotation, p: number, proj: ChartProjection, grid: PlotRect): ChartAnnotation | null {
  const panel = p > 0 ? { panelIndex: p } : {};
  if (item.kind === "text") {
    const at = fromRatio(proj, grid, item.x, item.y);
    if (!at) return null;
    return { id: item.id, color: item.color, kind: "text", at, text: item.text, size: item.size, ...(item.box ? { box: item.box } : {}), ...panel };
  }
  if (item.kind === "arrow") {
    const from = fromRatio(proj, grid, item.x1, item.y1);
    const to = fromRatio(proj, grid, item.x2, item.y2);
    if (!from || !to) return null;
    return {
      id: item.id,
      color: item.color,
      kind: "arrow",
      from,
      to,
      ...(item.head ? { head: item.head } : {}),
      ...(item.weight ? { weight: item.weight } : {}),
      ...(item.dash ? { dash: item.dash } : {}),
      ...panel,
    };
  }
  // スケールバーはチャートに置けない（画像の注釈だけの種類）
  if (item.kind === "scalebar") return null;
  const from = fromRatio(proj, grid, item.x, item.y);
  const to = fromRatio(proj, grid, item.x + item.w, item.y + item.h);
  if (!from || !to) return null;
  return {
    id: item.id,
    color: item.color,
    kind: item.kind,
    from,
    to,
    ...(item.fill ? { fill: item.fill } : {}),
    ...(item.weight ? { weight: item.weight } : {}),
    ...(item.dash ? { dash: item.dash } : {}),
    ...panel,
  };
}

/**
 * 部品から受けた比率の注釈を、保存するデータ座標の全体にする。
 * - 動かしていないもの（前の比率の形と同じ）は、前のデータ座標をそのまま使う（変換の誤差で保存を変えない）
 * - ほかの枠の注釈と、描けなくて分けておいた注釈（hidden）はそのまま残す
 * - 上限を超えるぶんは切る
 */
export function itemsToAnnotations(
  items: readonly ImageAnnotation[],
  p: number,
  previous: readonly ChartAnnotation[],
  proj: ChartProjection,
  grid: PlotRect,
): ChartAnnotation[] {
  const prevById = new Map(previous.map((a) => [a.id, a]));
  const mine: ChartAnnotation[] = [];
  for (const item of items) {
    const prev = prevById.get(item.id);
    if (prev && panelOf(prev) === p) {
      const prevItem = annotationToItem(prev, proj, grid);
      if (prevItem && JSON.stringify(prevItem) === JSON.stringify(item)) {
        mine.push(prev);
        continue;
      }
    }
    const a = itemToAnnotation(item, p, proj, grid);
    if (a) mine.push(a);
  }
  const itemIds = new Set(items.map((i) => i.id));
  const keep = previous.filter((a) => {
    if (panelOf(a) !== p) return true;
    if (itemIds.has(a.id)) return false;
    // この枠の注釈で部品に渡らなかったもの = 描けなくて分けた注釈
    const item = annotationToItem(a, proj, grid);
    return !item || isOutside(item);
  });
  // 並びは「ほかの枠・分けたもの → この枠」。描き重ねの順は枠の中で保たれる
  return [...keep, ...mine].slice(0, MAX_ANNOTATIONS);
}

// ── 矢印の先の吸い付き ─────────────────────────────────────────────

/** 吸い付く距離(px) */
export const SNAP_RADIUS_PX = 12;

export type SnapCandidate = { px: { x: number; y: number }; point: ChartPoint };

/** (x, y) から radius 以内で最も近い候補。無ければ null */
export function nearestCandidate(
  x: number,
  y: number,
  candidates: readonly SnapCandidate[],
  radius = SNAP_RADIUS_PX,
): SnapCandidate | null {
  let best: SnapCandidate | null = null;
  let bestD = radius;
  for (const c of candidates) {
    const d = Math.hypot(c.px.x - x, c.px.y - y);
    if (d <= bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

const sameCoord = (a: ChartCoord, b: ChartCoord): boolean =>
  typeof a === "number" || typeof b === "number"
    ? a === b
    : a.cat === b.cat && a.off === b.off && a.nth === b.nth;
const samePoint = (a: ChartPoint, b: ChartPoint): boolean => a.y === b.y && sameCoord(a.x, b.x);

/**
 * 矢印の先を、近くのデータ点へ吸い付ける。対象は「新しく描いた矢印」と「先だけを動かした矢印」。
 * 矢印ごと動かしたとき（始点も動く）は形を変えないので吸い付けない。始点は吸い付けない
 */
export function snapArrowTips(
  next: readonly ChartAnnotation[],
  previous: readonly ChartAnnotation[],
  snap: (a: ChartArrowAnnotation) => ChartPoint | null,
): ChartAnnotation[] {
  const prevById = new Map(previous.map((a) => [a.id, a]));
  return next.map((a) => {
    if (a.kind !== "arrow") return a;
    const prev = prevById.get(a.id);
    const tipOnly = prev && prev.kind === "arrow" && samePoint(prev.from, a.from) && !samePoint(prev.to, a.to);
    if (prev && !tipOnly) return a;
    const to = snap(a);
    return to ? { ...a, to } : a;
  });
}

/**
 * option の系列から、吸い付き先のデータ点を集める。左の軸・その枠の折れ線・散布図・棒
 * （積み上げた棒は見た位置が値と違うので除く）。項目の軸は index → 項目名
 */
export function collectSnapCandidates(
  series: readonly any[],
  panel: AnnotationPanel,
  proj: ChartProjection,
  limit = 20000,
): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const cats = panel.categories;
  for (const s of series) {
    if (!s || (s.type !== "line" && s.type !== "scatter" && s.type !== "bar")) continue;
    if (typeof s.id === "string" && s.id.includes(":")) continue;
    if (s.stack) continue;
    if ((s.xAxisIndex ?? 0) !== panel.xAxisIndex || (s.yAxisIndex ?? 0) !== panel.yAxisIndex) continue;
    if (!Array.isArray(s.data)) continue;
    for (let i = 0; i < s.data.length && out.length < limit; i++) {
      const d = s.data[i];
      const v = d !== null && typeof d === "object" && !Array.isArray(d) ? d.value : d;
      let xv: unknown;
      let yv: unknown;
      if (Array.isArray(v)) {
        [xv, yv] = v;
      } else {
        xv = i;
        yv = v;
      }
      if (typeof yv !== "number" || !Number.isFinite(yv)) continue;
      let x: ChartCoord;
      if (cats) {
        const idx = typeof xv === "number" ? xv : cats.indexOf(String(xv));
        if (!Number.isFinite(idx) || idx < 0 || idx >= cats.length) continue;
        x = axisValueToCategoryCoord(Math.round(idx), cats)!;
      } else {
        if (typeof xv !== "number" || !Number.isFinite(xv)) continue;
        x = xv;
      }
      const point: ChartPoint = { x, y: yv };
      const px = proj.toPx(point);
      if (px) out.push({ px, point });
    }
  }
  return out;
}

// ── 表示（custom series） ──────────────────────────────────────────

/** "#RRGGBB" に不透明度を付けた rgba（薄い塗りの色。枠線は不透明のままにするため色に混ぜる） */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

type Px = { x: number; y: number };

/**
 * 注釈 1 件を、ECharts の graphic 要素（custom series の renderItem が返す形）にする。
 * toPx は枠のデータ座標 → チャート要素上の px。width は枠の幅（線の太さ・文字の大きさの基準。
 * 重ね描きで編集するときの部品の幅と同じなので、編集中と表示で見た目が変わらない）。
 * 描けないもの（項目名が無い・対数軸で 0 以下）は null
 */
export function annotationGraphic(
  a: ChartAnnotation,
  toPx: (p: ChartPoint) => Px | null,
  width: number,
  fontFamily: string,
  /** 渡すと、文字の注釈をこの横幅の中に収める（狭い図だけ。長ければ折り返し、はみ出せば内へ寄せる） */
  fitX?: { x: number; width: number },
): Record<string, unknown> | null {
  const fill = PALETTE[a.color].fill;
  if (a.kind === "text") {
    const at = toPx(a.at);
    if (!at) return null;
    const fs = textFontPx(a.size, width);
    const px = fs * TEXT_BOX_PAD_X;
    const py = fs * TEXT_BOX_PAD_Y;
    let x = at.x - (a.box ? px : 0);
    let wrapWidth: number | null = null;
    if (fitX) {
      const pad = a.box ? px * 2 : 0;
      const max = fitX.width - pad - 4;
      const longest = Math.max(...a.text.split("\n").map((line) => approxTextWidth(line, fs)));
      if (longest > max) wrapWidth = max;
      const boxWidth = Math.min(longest, max) + pad;
      x = Math.max(fitX.x, Math.min(x, fitX.x + fitX.width - boxWidth - 2));
    }
    return {
      type: "text",
      silent: true,
      // 箱があるとき、箱は文字の外側に余白ぶん広がる（部品の描画と同じ）。ECharts は余白の内側に文字を
      // 置くので、余白ぶん左上へずらして文字の位置を (x, y) に合わせる
      x,
      y: at.y - (a.box ? py : 0),
      style: {
        text: a.text,
        ...(wrapWidth === null ? {} : { width: wrapWidth, overflow: "breakAll" }),
        ...(a.box ? { backgroundColor: PALETTE[a.box].fill, padding: [py, px] } : {}),
        fill: PALETTE[textColorOnBox(a.color, a.box)].fill,
        fontSize: fs,
        fontWeight: 500,
        fontFamily,
        lineHeight: fs * 1.25,
        align: "left",
        verticalAlign: "top",
      },
    };
  }
  const f = toPx(a.from);
  const t = toPx(a.to);
  if (!f || !t) return null;
  const sw = strokePx(width, a.weight);
  const lineDash = a.dash === "dashed" ? [sw * 4, sw * 3] : undefined;
  if (a.kind === "arrow") {
    const parts = arrowParts(f.x, f.y, t.x, t.y, sw, a.head);
    if (!parts) return null;
    const children: Record<string, unknown>[] = [
      {
        type: "line",
        silent: true,
        shape: { x1: parts.line.x1, y1: parts.line.y1, x2: parts.line.x2, y2: parts.line.y2 },
        style: { stroke: fill, lineWidth: sw, fill: "none", ...(lineDash ? { lineDash } : {}) },
      },
    ];
    for (const head of [parts.endHead, parts.startHead]) {
      if (head) children.push({ type: "polygon", silent: true, shape: { points: head }, style: { fill, stroke: "none" } });
    }
    return { type: "group", silent: true, children };
  }
  const x = Math.min(f.x, t.x);
  const y = Math.min(f.y, t.y);
  const w = Math.abs(t.x - f.x);
  const h = Math.abs(t.y - f.y);
  const style = {
    // 薄い塗りは下のデータが透ける。塗りつぶしは枠と同じ色
    fill: a.fill === "tint" ? withAlpha(fill, TINT_OPACITY) : a.fill === "solid" ? fill : "none",
    stroke: fill,
    lineWidth: sw,
    ...(lineDash ? { lineDash } : {}),
  };
  return a.kind === "rect"
    ? { type: "rect", silent: true, shape: { x, y, width: w, height: h }, style }
    : { type: "ellipse", silent: true, shape: { cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 }, style };
}

/**
 * 枠 1 つぶんの注釈の custom series。データは注釈 1 件につき 1 行（注釈の添字だけ）。
 * 軸の自動範囲・凡例・ツールチップ・系列の色の割り当てには関わらない
 * （データは null だけにして軸の自動範囲に寄与させない・tooltip を止める・凡例は名前を列挙するので載らない）
 */
export function annotationSeries(args: {
  panelIndex: number;
  annotations: readonly ChartAnnotation[];
  xAxisIndex: number;
  yAxisIndex: number;
  categories: string[] | null;
  xLog: boolean;
  yLog: boolean;
  fontFamily: string;
  /** 狭い図。文字の注釈を描画枠の横幅に収める */
  compact?: boolean;
}) {
  const { panelIndex, annotations, xAxisIndex, yAxisIndex, categories, xLog, yLog, fontFamily, compact } = args;
  const id = `${ANNOTATION_SERIES_ID_PREFIX}${panelIndex}`;
  return {
    id,
    name: id,
    type: "custom" as const,
    // 値は持たない（null は軸の自動範囲に数えられない）。注釈は dataIndex で引く
    data: annotations.map(() => [null]),
    xAxisIndex,
    yAxisIndex,
    silent: true,
    animation: false,
    // 描画枠の外（軸の範囲の外）には描かない。編集も描画枠の中だけなので、外にはみ出すのは
    // 軸の範囲を後から狭めたときだけ。はみ出しを見せると、軸と食い違う印になる
    clip: true,
    z: 8,
    tooltip: { show: false, trigger: "none" as const },
    renderItem: (params: any, api: any) => {
      const a = annotations[params?.dataIndex];
      const cs = params?.coordSys;
      if (!a || !cs) return { type: "group", children: [] };
      const toPx = (p: ChartPoint): Px | null => {
        const vx = coordToAxisValue(p.x, categories);
        if (vx === null || !Number.isFinite(p.y)) return null;
        if ((!categories && xLog && vx <= 0) || (yLog && p.y <= 0)) return null;
        if (categories) {
          // 項目の軸は小数の位置が丸められるので、整数の項目の中央から自前で補う
          const n = categories.length;
          const c0 = api.coord([0, p.y]);
          const c1 = n > 1 ? api.coord([n - 1, p.y]) : c0;
          if (!Array.isArray(c0) || !Array.isArray(c1)) return null;
          const x = categoryValueToPx(vx, n, c0[0], c1[0], cs.width);
          return Number.isFinite(x) && Number.isFinite(c0[1])
            ? { x: clampToPanel(x, cs.x, cs.width), y: clampToPanel(c0[1], cs.y, cs.height) }
            : null;
        }
        const r = api.coord([vx, p.y]);
        return Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1])
          ? { x: clampToPanel(r[0], cs.x, cs.width), y: clampToPanel(r[1], cs.y, cs.height) }
          : null;
      };
      return (
        annotationGraphic(a, toPx, cs.width, fontFamily, compact ? cs : undefined) ?? { type: "group", children: [] }
      );
    },
  };
}
