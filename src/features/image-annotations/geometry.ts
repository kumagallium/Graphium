// 画像注釈の純ロジック（DOM に触れない）。
// 比率座標（0〜1）の丸め・移動・リサイズ・当たり判定・読み込みの関所をまとめる。

import type {
  AnnotationColor,
  ArrowAnnotation,
  ArrowHead,
  ImageAnnotation,
  ScalebarAnnotation,
  ScalebarUnit,
  ShapeAnnotation,
  ShapeFill,
  StrokeDash,
  StrokeWeight,
  TextAnnotation,
  TextBox,
} from "./types";
import { ownSet } from "../../lib/own-table";

export const ANNOTATION_COLORS: AnnotationColor[] = ["vermillion", "orange", "blue", "green", "black", "white"];
/** 未知の色・新しく描くときの既定の色 */
export const DEFAULT_ANNOTATION_COLOR: AnnotationColor = "vermillion";
export const MAX_ANNOTATIONS = 200;
/** 1 つのノートの注釈の合計の上限（読み込み時。画像を並べた他人のノートで描画を膨らませない） */
export const MAX_ANNOTATIONS_PER_NOTE = 2000;
export const MAX_TEXT_LENGTH = 500;
/** 1 つの文字注釈の行数の上限（行ごとに描画の要素を作るので、改行だらけの値で膨らませない） */
export const MAX_TEXT_LINES = 20;
/** これより小さい図形（比率）はドラッグが短いとみなして作らない */
export const MIN_SHAPE_SIZE = 0.01;

/** 四角・円の薄い塗りの不透明度 */
export const TINT_OPACITY = 0.2;

// 注釈の色。論文の図にそのまま使えるよう、色覚の多様性に配慮した Okabe–Ito の配色から選ぶ
// （Okabe & Ito, "Color Universal Design", 2008。学術誌の図で広く使われる）。
// 縁取りは付けない（論文の図の作法。暗い写真には白を選ぶ）。縁を付けると二重線に見え、図が騒がしくなる。
// 画像の重ね描きとチャートの注釈（custom series）で共有する
export const PALETTE: Record<AnnotationColor, { fill: string }> = {
  vermillion: { fill: "#D55E00" },
  orange: { fill: "#E69F00" },
  blue: { fill: "#0072B2" },
  green: { fill: "#009E73" },
  black: { fill: "#000000" },
  white: { fill: "#FFFFFF" },
};

/** 文字サイズ → 表示幅に対する比率 */
export const TEXT_SIZE_RATIO = { s: 0.022, m: 0.03, l: 0.04 } as const;
export const MIN_TEXT_PX = 11;
export const LINE_RATIO = 0.0025;
export const MIN_LINE_PX = 1.25;

/** 文字の px サイズ（幅に比例・最小 11px） */
export function textFontPx(size: TextAnnotation["size"], width: number): number {
  return Math.max(MIN_TEXT_PX, TEXT_SIZE_RATIO[size] * width);
}

/** 線の太さ px（幅に比例）。標準は最小 1.25px、細は標準の 0.6 倍（最小 1px）、太は 1.8 倍（最小 2px） */
export function strokePx(width: number, weight?: StrokeWeight): number {
  const base = Math.max(MIN_LINE_PX, LINE_RATIO * width);
  if (weight === "thin") return Math.max(1, base * 0.6);
  if (weight === "bold") return Math.max(2, base * 1.8);
  return base;
}

/** 破線の strokeDasharray（線の太さ sw に比例）。実線は undefined */
export function dashArray(dash: StrokeDash | undefined, sw: number): string | undefined {
  return dash === "dashed" ? `${sw * 4} ${sw * 3}` : undefined;
}

export type ArrowParts = {
  /** 線（頭のへこみで止める）の両端 */
  line: { x1: number; y1: number; x2: number; y2: number };
  /** 先端の頭・始点の頭（両向きのとき）の三角形の頂点。無ければ null */
  endHead: Array<[number, number]> | null;
  startHead: Array<[number, number]> | null;
};

/**
 * 矢印の形（px）。頭は細身（開き約 34°）で、根元を少しへこませ、線は頭の根元のへこみで止める。
 * 頭は線の太さに比例。長さ 0 の矢印は null。画像の重ね描きとチャートの注釈で共有する
 */
export function arrowParts(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  sw: number,
  headKind: ArrowHead | undefined,
): ArrowParts | null {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len === 0 || !Number.isFinite(len)) return null;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const both = headKind === "both";
  const noHead = headKind === "none";
  const headLen = Math.min(both ? len / 2 : len, Math.max(10, sw * 6));
  const headHalf = headLen * 0.3;
  // 先端 (tx,ty) から向き (dx,dy) の頭の三角形と、線が止まるへこみの点
  const head = (tx: number, ty: number, dx: number, dy: number) => {
    const bx = tx - dx * headLen;
    const by = ty - dy * headLen;
    return {
      notch: { x: tx - dx * headLen * 0.75, y: ty - dy * headLen * 0.75 },
      points: [
        [tx, ty],
        [bx - dy * headHalf, by + dx * headHalf],
        [tx - dx * headLen * 0.75, ty - dy * headLen * 0.75],
        [bx + dy * headHalf, by - dx * headHalf],
      ] as Array<[number, number]>,
    };
  };
  const endHead = noHead ? null : head(x2, y2, ux, uy);
  const startHead = both ? head(x1, y1, -ux, -uy) : null;
  return {
    line: {
      x1: startHead ? startHead.notch.x : x1,
      y1: startHead ? startHead.notch.y : y1,
      x2: endHead ? endHead.notch.x : x2,
      y2: endHead ? endHead.notch.y : y2,
    },
    endHead: endHead ? endHead.points : null,
    startHead: startHead ? startHead.points : null,
  };
}

/** 消毒: 知らない値は項目ごと落とす（省略＝既定）。保存は既定以外のときだけ書く */
export function strokeProps(r: Record<string, unknown>): { weight?: StrokeWeight; dash?: StrokeDash } {
  return {
    ...(r.weight === "thin" || r.weight === "bold" ? { weight: r.weight } : {}),
    ...(r.dash === "dashed" ? { dash: "dashed" as const } : {}),
  };
}

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

/** 図形の端（x + w）を丸める。足し算で溢れた ±Infinity は端に寄せる（0 にすると幅が負になる） */
function clampEdge(v: number): number {
  if (v === Infinity) return 1;
  return clamp01(v);
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

let idSeq = 0;
export function newAnnotationId(): string {
  idSeq += 1;
  return `ann-${Date.now().toString(36)}-${idSeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** XML 1.0 で使えない文字（制御文字・U+FFFE/FFFF・対の無いサロゲート）。改行とタブは含めない */
const XML_INVALID_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** 注釈の文字から XML で使えない文字を取り除く（SVG にして画像化するとき、整形式でなくなるのを防ぐ） */
export function stripXmlInvalidChars(s: string): string {
  return s.replace(XML_INVALID_CHARS, "");
}

/**
 * ノート全体の注釈（blockId → 注釈の並び）を消毒する。各値は sanitizeAnnotations を通し、
 * ノート全体の上限（MAX_ANNOTATIONS_PER_NOTE）と __proto__ キーの除外をかける。
 * ストアの復元と、書き出し（印刷・Word）の入口で共有する。オブジェクト以外は空。
 */
export function sanitizeAnnotationMap(snapshot: unknown): Record<string, ImageAnnotation[]> {
  const out: Record<string, ImageAnnotation[]> = {};
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return out;
  let total = 0;
  for (const [k, v] of Object.entries(snapshot as Record<string, unknown>)) {
    // __proto__ は保存（obj[k] = v）で書けないキー。ブロック id にはならない
    if (k === "__proto__") continue;
    // ノート全体の上限。画像ごとの上限（200）だけだと、画像を並べた他人のノートで描画が膨らむ
    if (total >= MAX_ANNOTATIONS_PER_NOTE) break;
    const items = sanitizeAnnotations(v).slice(0, MAX_ANNOTATIONS_PER_NOTE - total);
    if (items.length > 0) {
      ownSet(out, k, items);
      total += items.length;
    }
  }
  return out;
}

/**
 * 保存データ・共有ノートの他人のデータを読む関所。
 * 形の違う要素は捨て、座標は 0〜1 に丸め、未知の色は既定の色（朱）にする。例外は投げない。
 */
export function sanitizeAnnotations(input: unknown): ImageAnnotation[] {
  if (!Array.isArray(input)) return [];
  const out: ImageAnnotation[] = [];
  const seen = new Set<string>();
  // id が無い・重なる要素に振る id。乱数にすると、開くたびに保存の形が変わり
  // 「開いただけで書き換わる」になるので、並び順から決まる値にする
  const fallbackId = (index: number): string => {
    let candidate = `ann-r${index}`;
    let n = 0;
    while (seen.has(candidate)) candidate = `ann-r${index}-${++n}`;
    return candidate;
  };
  let index = -1;
  for (const raw of input) {
    index += 1;
    if (out.length >= MAX_ANNOTATIONS) break;
    try {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      let id = typeof r.id === "string" && r.id.length > 0 && r.id.length <= 100 ? r.id : "";
      if (!id || seen.has(id)) id = fallbackId(index);
      const color: AnnotationColor = ANNOTATION_COLORS.includes(r.color as AnnotationColor)
        ? (r.color as AnnotationColor)
        : DEFAULT_ANNOTATION_COLOR;
      if (r.kind === "text") {
        const x = num(r.x);
        const y = num(r.y);
        if (x === null || y === null || typeof r.text !== "string") continue;
        const text = stripXmlInvalidChars(r.text).slice(0, MAX_TEXT_LENGTH).split("\n").slice(0, MAX_TEXT_LINES).join("\n");
        // 空白・改行だけの文字は見えないので捨てる
        if (text.trim().length === 0) continue;
        const size = r.size === "s" || r.size === "l" ? r.size : "m";
        const box = r.box === "white" || r.box === "black" ? r.box : undefined;
        out.push({ id, color, kind: "text", x: clamp01(x), y: clamp01(y), text, size, ...(box ? { box } : {}) });
      } else if (r.kind === "scalebar") {
        const x = num(r.x);
        const y = num(r.y);
        const unit = normalizeScalebarUnit(r.unit);
        // 値・幅・単位が正しくないスケールバーは、棒の長さが決まらないので捨てる
        if (x === null || y === null || unit === null) continue;
        if (
          !isValidScalebarNumber(r.value) ||
          !isValidScalebarNumber(r.fieldWidth) ||
          r.value > r.fieldWidth ||
          r.value / r.fieldWidth < MIN_SCALEBAR_RATIO
        )
          continue;
        const box = r.box === "white" || r.box === "black" ? r.box : undefined;
        const ratio = r.value / r.fieldWidth;
        out.push({
          id,
          color,
          kind: "scalebar",
          // 棒の右端が枠に収まるよう、左端を丸める
          x: Math.min(clamp01(x), 1 - ratio),
          y: clamp01(y),
          value: r.value,
          unit,
          fieldWidth: r.fieldWidth,
          ...(box ? { box } : {}),
        });
      } else if (r.kind === "arrow") {
        const x1 = num(r.x1);
        const y1 = num(r.y1);
        const x2 = num(r.x2);
        const y2 = num(r.y2);
        if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
        out.push({
          id,
          color,
          kind: "arrow",
          x1: clamp01(x1),
          y1: clamp01(y1),
          x2: clamp01(x2),
          y2: clamp01(y2),
          ...(r.head === "both" || r.head === "none" ? { head: r.head as ArrowHead } : {}),
          ...strokeProps(r),
        });
      } else if (r.kind === "rect" || r.kind === "ellipse") {
        const x = num(r.x);
        const y = num(r.y);
        const w = num(r.w);
        const h = num(r.h);
        if (x === null || y === null || w === null || h === null) continue;
        // 負の幅・高さは左上基点に正規化してから 0〜1 に収める
        const xa = clamp01(x);
        const xb = clampEdge(x + w);
        const ya = clamp01(y);
        const yb = clampEdge(y + h);
        const x0 = Math.min(xa, xb);
        const x1 = Math.max(xa, xb);
        const y0 = Math.min(ya, yb);
        const y1 = Math.max(ya, yb);
        out.push({
          id,
          color,
          kind: r.kind,
          x: x0,
          y: y0,
          w: x1 - x0,
          h: y1 - y0,
          // 知らない値は枠だけ。塗るときだけ持つ（保存の形を変えない）
          ...(r.fill === "tint" || r.fill === "solid" ? { fill: r.fill } : {}),
          ...strokeProps(r),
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

/** 塗った図形か（内側も当たりにする） */
export function isFilled(a: ShapeAnnotation): boolean {
  return a.fill === "tint" || a.fill === "solid";
}

/** 塗りボタンを押したときの次の塗り: 枠だけ → 薄く → 塗りつぶし → 枠だけ */
export function nextShapeFill(f: ShapeFill | undefined): ShapeFill {
  return f === "tint" ? "solid" : f === "solid" ? "none" : "tint";
}

/** 文字の背景ボタンを押したときの次の背景: なし → 白 → 黒 → なし */
export function nextTextBox(b: TextBox | undefined): TextBox | undefined {
  return b === undefined ? "white" : b === "white" ? "black" : undefined;
}

/**
 * 箱の上で実際に使う文字の色。箱と同じ色の文字は見えないので、反対の色にする
 * （白い箱に白い文字 → 黒、黒い箱に黒い文字 → 白）。
 */
export function textColorOnBox(color: AnnotationColor, box: TextBox | undefined): AnnotationColor {
  if (box === "white" && color === "white") return "black";
  if (box === "black" && color === "black") return "white";
  return color;
}

/** 文字の背景の箱の余白（文字の大きさに対する比率） */
export const TEXT_BOX_PAD_X = 0.3;
export const TEXT_BOX_PAD_Y = 0.12;

/** 図形が小さすぎる（ドラッグが短い）か */
export function isTooSmall(a: ImageAnnotation, minSize = MIN_SHAPE_SIZE): boolean {
  if (a.kind === "text" || a.kind === "scalebar") return false;
  if (a.kind === "arrow") return Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < minSize;
  return a.w < minSize && a.h < minSize;
}

/** ドラッグ始点・終点から四角・円の外接矩形を作る（向きは問わない） */
export function rectFromPoints(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { x: number; y: number; w: number; h: number } {
  const x0 = clamp01(Math.min(ax, bx));
  const x1 = clamp01(Math.max(ax, bx));
  const y0 = clamp01(Math.min(ay, by));
  const y1 = clamp01(Math.max(ay, by));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** 要素を (dx,dy) 動かす。枠からはみ出さないよう、動かせる量を丸める */
export function moveAnnotation(a: ImageAnnotation, dx: number, dy: number): ImageAnnotation {
  if (a.kind === "text") {
    return { ...a, x: clamp01(a.x + dx), y: clamp01(a.y + dy) };
  }
  if (a.kind === "scalebar") {
    // 棒の右端が枠からはみ出さないようにする
    return { ...a, x: Math.min(clamp01(a.x + dx), 1 - scalebarRatio(a)), y: clamp01(a.y + dy) };
  }
  if (a.kind === "arrow") {
    const minX = Math.min(a.x1, a.x2);
    const maxX = Math.max(a.x1, a.x2);
    const minY = Math.min(a.y1, a.y2);
    const maxY = Math.max(a.y1, a.y2);
    const ddx = Math.min(1 - maxX, Math.max(-minX, dx));
    const ddy = Math.min(1 - maxY, Math.max(-minY, dy));
    return { ...a, x1: a.x1 + ddx, y1: a.y1 + ddy, x2: a.x2 + ddx, y2: a.y2 + ddy };
  }
  const ddx = Math.min(1 - (a.x + a.w), Math.max(-a.x, dx));
  const ddy = Math.min(1 - (a.y + a.h), Math.max(-a.y, dy));
  return { ...a, x: a.x + ddx, y: a.y + ddy };
}

/** 矢印の端点（1 = 始点, 2 = 先端）を (x,y) へ動かす */
export function moveArrowEnd(a: ArrowAnnotation, end: 1 | 2, x: number, y: number): ArrowAnnotation {
  return end === 1
    ? { ...a, x1: clamp01(x), y1: clamp01(y) }
    : { ...a, x2: clamp01(x), y2: clamp01(y) };
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** 四角・円の四隅の座標 */
export function shapeCorners(a: ShapeAnnotation): Record<Corner, { x: number; y: number }> {
  return {
    nw: { x: a.x, y: a.y },
    ne: { x: a.x + a.w, y: a.y },
    sw: { x: a.x, y: a.y + a.h },
    se: { x: a.x + a.w, y: a.y + a.h },
  };
}

/** 四角・円を、角 corner を (x,y) へ動かして大きさ変更する（反対の角が固定・反転にも対応） */
export function resizeShape(a: ShapeAnnotation, corner: Corner, x: number, y: number): ShapeAnnotation {
  const c = shapeCorners(a);
  const opposite = { nw: c.se, ne: c.sw, sw: c.ne, se: c.nw }[corner];
  const r = rectFromPoints(opposite.x, opposite.y, x, y);
  return { ...a, ...r };
}

/** 点 (px,py) と線分の距離 */
export function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.min(1, Math.max(0, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * 1 文字の幅（em）の概算。全角は 1em。半角は M・W を 0.9em、ほかの大文字を 0.7em、
 * 細い文字（i・l・句読点・空白）を 0.3em、それ以外（小文字・数字）を 0.56em とする
 */
export function charEm(ch: string): number {
  if (ch.charCodeAt(0) >= 0x80) return 1;
  if (ch === "M" || ch === "W") return 0.9;
  if (ch >= "A" && ch <= "Z") return 0.7;
  if ("il.,:;!|'` ".includes(ch)) return 0.3;
  return 0.56;
}

/**
 * 文字のおおよその箱（px）。x,y は文字の左上。
 * 幅は全角を 1em、半角は文字の形で概算する（charEm）。改行は行として数える。書き出し（印刷・Word）の
 * 文字の箱はこの概算で作るので、狭く見積もると文字が箱からはみ出す。少し広めに倒す。
 */
export function textBoxPx(
  a: TextAnnotation,
  width: number,
  height: number,
): { x: number; y: number; w: number; h: number } {
  const fs = textFontPx(a.size, width);
  const lines = a.text.split("\n");
  let maxEm = 0;
  for (const line of lines) {
    let em = 0;
    for (const ch of line) em += charEm(ch);
    maxEm = Math.max(maxEm, em);
  }
  return {
    x: a.x * width,
    y: a.y * height,
    w: Math.max(fs, maxEm * fs),
    h: lines.length * fs * 1.25,
  };
}


// ── スケールバー ──

/** 単位の許可リスト（µ は U+00B5、Å は U+00C5） */
export const SCALEBAR_UNITS: ScalebarUnit[] = ["nm", "µm", "mm", "cm", "m", "Å"];
/** value・fieldWidth の上限 */
export const MAX_SCALEBAR_VALUE = 1e9;
/**
 * 画像の幅・棒の長さの下限。どの単位でも実用上これより小さい値は無い。
 * 極小の値（5e-324 など）は比率や対数の計算で 0・-Infinity に落ち、計算が終わらない・見えない棒になるので弾く
 */
export const MIN_SCALEBAR_VALUE = 1e-6;
/** 棒の長さが画像の幅に占める比率の下限（これより短い棒は見えない） */
export const MIN_SCALEBAR_RATIO = 1e-4;

/** 単位の読み替え: "um"・ギリシャ文字の μ・オングストローム記号は許可リストの形へ。許可外は null */
export function normalizeScalebarUnit(u: unknown): ScalebarUnit | null {
  if (typeof u !== "string") return null;
  const s = u === "um" || u === "μm" ? "µm" : u === "Å" ? "Å" : u;
  return (SCALEBAR_UNITS as string[]).includes(s) ? (s as ScalebarUnit) : null;
}

/** 棒の長さ・画像の幅として正しい値か（有限の正の数・上限以内） */
export function isValidScalebarNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= MIN_SCALEBAR_VALUE && v <= MAX_SCALEBAR_VALUE;
}

/** 棒の長さ（枠の幅に対する比率）= value / fieldWidth。不正な値は 0 */
export function scalebarRatio(a: { value: number; fieldWidth: number }): number {
  if (!isValidScalebarNumber(a.value) || !isValidScalebarNumber(a.fieldWidth)) return 0;
  return Math.min(1, a.value / a.fieldWidth);
}

/** 数値を指数表記にせず短く書く（500 → "500"、0.5 → "0.5"） */
export function formatScalebarNumber(v: number): string {
  const s = String(Number(v.toPrecision(10)));
  if (!s.includes("e")) return s;
  return v.toFixed(12).replace(/\.?(?<!0)0+$/, "");
}

/** 棒の上に書く文字（「500 nm」） */
/** 長さの単位の、1 つ下の単位と倍率（文字を 1 以上の数で書くため）。Å は換算しない */
const SMALLER_UNIT: Partial<Record<ScalebarUnit, { unit: ScalebarUnit; factor: number }>> = {
  m: { unit: "cm", factor: 100 },
  cm: { unit: "mm", factor: 10 },
  mm: { unit: "µm", factor: 1000 },
  "µm": { unit: "nm", factor: 1000 },
};

/**
 * スケールバーの文字。1 より小さい値は、1 つ下の単位に直して書く（0.5 µm → 500 nm）。
 * 論文の図ではこの書き方が普通。保存する値と単位は変えない（文字だけ）
 */
export function scalebarLabel(a: { value: number; unit: ScalebarUnit }): string {
  let value = a.value;
  let unit = a.unit;
  for (let i = 0; i < 4 && value < 1; i++) {
    const next = SMALLER_UNIT[unit];
    if (!next) break;
    value *= next.factor;
    unit = next.unit;
  }
  // 換算で出る 499.99999… のような誤差を丸める
  value = Math.round(value * 1e6) / 1e6;
  return `${formatScalebarNumber(value)} ${unit}`;
}

/**
 * 画像の幅 fieldWidth に対して、棒の長さの初期値を提案する。
 * 幅の 15〜25% に入るキリのよい値（1・2・5 × 10 の累乗）で、20% に近いもの。入るものが無ければ 20% に近い値。
 * 不正な幅は 1。
 */
export function niceScaleLength(fieldWidth: number): number {
  if (!isValidScalebarNumber(fieldWidth)) return 1;
  const target = fieldWidth * 0.2;
  const e0 = Math.floor(Math.log10(target));
  // 下限で弾いているが、念のため: 指数が有限でなければループが終わらないので打ち切る
  if (!Number.isFinite(e0)) return 1;
  const cands: number[] = [];
  for (let k = e0 - 2; k <= e0 + 2; k++) {
    for (const m of [1, 2, 5]) cands.push(Number((m * 10 ** k).toPrecision(12)));
  }
  const dist = (c: number) => Math.abs(Math.log(c / target));
  const inWindow = cands.filter((c) => c >= fieldWidth * 0.15 - 1e-12 * fieldWidth && c <= fieldWidth * 0.25 + 1e-12 * fieldWidth);
  const pool = inWindow.length > 0 ? inWindow : cands;
  return pool.reduce((best, c) => (dist(c) < dist(best) ? c : best));
}

export type ScalebarLayout = {
  /** 棒（px） */
  bar: { x: number; y: number; w: number; h: number };
  /** 文字: 中央の x・上端の y・大きさ・内容 */
  label: { cx: number; y: number; fs: number; text: string };
  /** 文字の背景の箱の矩形（px） */
  backdrop: { x: number; y: number; w: number; h: number };
  /** 当たり判定・選択枠に使う、棒と文字の箱を合わせた外接矩形（px） */
  bounds: { x: number; y: number; w: number; h: number };
};

/** スケールバーの形（px）。画面と書き出しで共有する。太さ・文字の大きさは表示幅に比例 */
export function scalebarLayout(a: ScalebarAnnotation, width: number, height: number): ScalebarLayout {
  const fs = textFontPx("m", width);
  const barH = Math.max(3, width * 0.008);
  const barW = scalebarRatio(a) * width;
  const bar = { x: a.x * width, y: a.y * height - barH, w: barW, h: barH };
  const text = scalebarLabel(a);
  let em = 0;
  for (const ch of text) em += charEm(ch);
  const lw = Math.max(fs, em * fs);
  const lh = fs * 1.25;
  const cx = bar.x + barW / 2;
  const ly = bar.y - fs * 0.25 - lh;
  const px = fs * TEXT_BOX_PAD_X;
  const py = fs * TEXT_BOX_PAD_Y;
  const backdrop = { x: cx - lw / 2 - px, y: ly - py, w: lw + px * 2, h: lh + py * 2 };
  const x0 = Math.min(bar.x, backdrop.x);
  const y0 = Math.min(bar.y, backdrop.y);
  const x1 = Math.max(bar.x + bar.w, backdrop.x + backdrop.w);
  const y1 = bar.y + bar.h;
  return { bar, label: { cx, y: ly, fs, text }, backdrop, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}
/**
 * 点（比率座標）が要素の上か。width/height は表示枠の px（px 単位の許容幅の換算に使う）。
 * 四角・円は縁の近くで当たる（塗りなしのため）。
 */
export function hitTest(a: ImageAnnotation, px: number, py: number, width: number, height: number): boolean {
  // 太い線でも縁で選べるよう、許容幅は線の太さに合わせる
  const tol = Math.max(8, strokePx(width, a.kind === "text" || a.kind === "scalebar" ? undefined : a.weight) * 2);
  const X = px * width;
  const Y = py * height;
  if (a.kind === "text") {
    const b = textBoxPx(a, width, height);
    return X >= b.x - 4 && X <= b.x + b.w + 4 && Y >= b.y - 4 && Y <= b.y + b.h + 4;
  }
  if (a.kind === "scalebar") {
    // 棒と文字の箱（外接矩形）。細い棒だけでも掴めるよう、少し余白を足す
    const b = scalebarLayout(a, width, height).bounds;
    return X >= b.x - 4 && X <= b.x + b.w + 4 && Y >= b.y - 4 && Y <= b.y + b.h + 4;
  }
  if (a.kind === "arrow") {
    return distanceToSegment(X, Y, a.x1 * width, a.y1 * height, a.x2 * width, a.y2 * height) <= tol;
  }
  const x = a.x * width;
  const y = a.y * height;
  const w = a.w * width;
  const h = a.h * height;
  if (a.kind === "rect") {
    const inOuter = X >= x - tol && X <= x + w + tol && Y >= y - tol && Y <= y + h + tol;
    const inInner = X > x + tol && X < x + w - tol && Y > y + tol && Y < y + h - tol;
    // 塗った四角は内側も当たり（見えている面を押して選べる）
    return isFilled(a) ? inOuter : inOuter && !inInner;
  }
  // 楕円: 正規化した半径が 1 の近傍かで縁を判定
  const rx = w / 2;
  const ry = h / 2;
  if (rx <= 0 || ry <= 0) return Math.hypot(X - (x + rx), Y - (y + ry)) <= tol;
  const nx = (X - (x + rx)) / rx;
  const ny = (Y - (y + ry)) / ry;
  const d = Math.hypot(nx, ny);
  const edgeTol = tol / Math.min(rx, ry);
  if (isFilled(a)) return d <= 1 + edgeTol;
  return Math.abs(d - 1) <= edgeTol;
}

/** 手前（配列の後ろ）の要素から順に探して、最初に当たったもの */
export function pickTopmost(
  items: ImageAnnotation[],
  px: number,
  py: number,
  width: number,
  height: number,
): ImageAnnotation | null {
  for (let i = items.length - 1; i >= 0; i--) {
    if (hitTest(items[i], px, py, width, height)) return items[i];
  }
  return null;
}

// ── 写っているスケールバーをなぞって校正する ──

/** これより短い動き（表示 px）はドラッグ扱いにしない（押しただけ） */
export const CALIBRATION_MIN_DRAG_PX = 6;

/**
 * なぞった 2 点（比率座標）の長さを、表示枠の幅に対する比率にする。
 * 縦横の比率はそれぞれ幅・高さが基準なので、表示 px に直してから距離を取る（斜めでも正しい）。
 * 画面に出ている枠（画像の縦横比そのまま）の大きさを渡す。枠が測れなければ 0
 */
export function calibrationRatio(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  width: number,
  height: number,
): number {
  if (!(width > 0) || !(height > 0)) return 0;
  return Math.hypot((p2.x - p1.x) * width, (p2.y - p1.y) * height) / width;
}

/** なぞった長さ（物理量）と比率から、画像の幅（同じ単位）を求める。使える値にならなければ null */
export function fieldWidthFromCalibration(length: number, ratio: number): number | null {
  if (!isValidScalebarNumber(length) || !(ratio > 0)) return null;
  const width = Number((length / ratio).toPrecision(6));
  return isValidScalebarNumber(width) ? width : null;
}
