// 手書き（インク）の筆跡のモデルと幾何（純ロジック。DOM に触れない）
//
// 手書きは「書く画面」で筆跡として持ち、ノートへは PNG の画像ブロックとして入れる
// （新しいブロック種は足さない。古い版のアプリは知らないブロックを読み込みで落とすので、
// 画像にしておけば、どの版・どの書き出しでもそのまま読める）。
// 筆跡そのものの保存は、書く部品（WebView のキャンバスか PencilKit か）を決めてから。

/** 筆跡の 1 点。座標は書く面の CSS px、p は筆圧（0〜1） */
export type InkPoint = { x: number; y: number; p: number };

export type InkStroke = {
  color: string;
  /** 基準の太さ（CSS px）。実際の太さは筆圧で変わる */
  width: number;
  points: InkPoint[];
};

export type InkBounds = { x: number; y: number; width: number; height: number };

/** 筆圧を持たない入力（指・マウス）に入れる筆圧 */
export const DEFAULT_PRESSURE = 0.5;

/** 筆圧 p のときの線の太さ。p = 0.5 で基準の太さになる */
export function widthAt(base: number, p: number): number {
  const pressure = Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : DEFAULT_PRESSURE;
  return base * (0.45 + 1.1 * pressure);
}

/** ポインタの筆圧を、筆跡に入れる値へ直す（ペン以外と、筆圧 0 を返すペンは一定値） */
export function normalizePressure(pointerType: string, pressure: number): number {
  if (pointerType !== "pen") return DEFAULT_PRESSURE;
  if (!Number.isFinite(pressure) || pressure <= 0) return DEFAULT_PRESSURE;
  return Math.min(1, pressure);
}

/**
 * 直前の点から近すぎる点か（同じ場所の点を溜めない）。
 * 止めたまま筆圧だけ変わる点も捨てる（線の見た目は変わらない）
 */
export function isTooClose(prev: InkPoint | undefined, next: InkPoint, minDistance = 0.35): boolean {
  if (!prev) return false;
  return Math.hypot(next.x - prev.x, next.y - prev.y) < minDistance;
}

/** 筆跡ぜんぶを囲む矩形（線の太さの分も含む）。筆跡が無ければ null */
export function strokesBounds(strokes: readonly InkStroke[]): InkBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      const half = widthAt(stroke.width, pt.p) / 2;
      minX = Math.min(minX, pt.x - half);
      minY = Math.min(minY, pt.y - half);
      maxX = Math.max(maxX, pt.x + half);
      maxY = Math.max(maxY, pt.y + half);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** 点 (px, py) から線分 a-b までの距離 */
export function distanceToSegment(px: number, py: number, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(px - a.x, py - a.y);
  const t = Math.min(1, Math.max(0, ((px - a.x) * dx + (py - a.y) * dy) / lengthSq));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

/** 消しゴム（半径 radius）が筆跡に触れているか */
export function strokeHit(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    return Math.hypot(x - pts[0].x, y - pts[0].y) <= radius + widthAt(stroke.width, pts[0].p) / 2;
  }
  for (let i = 1; i < pts.length; i++) {
    const reach = radius + widthAt(stroke.width, Math.max(pts[i - 1].p, pts[i].p)) / 2;
    if (distanceToSegment(x, y, pts[i - 1], pts[i]) <= reach) return true;
  }
  return false;
}

/** 消しゴムが触れた筆跡を除いた列。何も触れなければ同じ配列を返す */
export function eraseAt(strokes: readonly InkStroke[], x: number, y: number, radius: number): readonly InkStroke[] {
  const kept = strokes.filter((stroke) => !strokeHit(stroke, x, y, radius));
  return kept.length === strokes.length ? strokes : kept;
}

export type InkExportLayout = {
  /** 切り出す範囲（書く面の CSS px。余白こみ） */
  crop: InkBounds;
  /** 画像の画素数 */
  pixelWidth: number;
  pixelHeight: number;
  /** CSS px → 画素の倍率 */
  scale: number;
};

/**
 * 画像に書き出す範囲と大きさ。筆跡のまわりに余白を付け、書く面からはみ出さないように切る。
 * 長辺が maxEdge 画素を超えるときは倍率を下げる（大きな画像を素材に溜めないため）
 */
export function exportLayout(
  strokes: readonly InkStroke[],
  surface: { width: number; height: number },
  options: { padding?: number; scale?: number; maxEdge?: number } = {},
): InkExportLayout | null {
  const bounds = strokesBounds(strokes);
  if (!bounds) return null;
  const padding = options.padding ?? 24;
  const x = Math.max(0, Math.floor(bounds.x - padding));
  const y = Math.max(0, Math.floor(bounds.y - padding));
  const right = Math.min(surface.width, Math.ceil(bounds.x + bounds.width + padding));
  const bottom = Math.min(surface.height, Math.ceil(bounds.y + bounds.height + padding));
  const width = Math.max(1, right - x);
  const height = Math.max(1, bottom - y);
  const maxEdge = options.maxEdge ?? 3200;
  const scale = Math.min(options.scale ?? 2, maxEdge / Math.max(width, height));
  return {
    crop: { x, y, width, height },
    pixelWidth: Math.max(1, Math.round(width * scale)),
    pixelHeight: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

/** 素材に付けるファイル名（例: 手書き 2026-12-21 14.05.png）。: はファイル名に使えない OS があるので . で区切る */
export function inkFileName(prefix: string, now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  // 秒まで入れる（同じ分のうちに書き直して書き終えても、前の画像と同じ名前にならないように）
  const time = `${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  return `${prefix} ${date} ${time}.png`;
}

// ── 筆跡を文字列にする（書きかけの欄をノートに保存するため） ──
//
// 形: [{ c: 色, w: 太さ, p: [x, y, 筆圧, x, y, 筆圧, …] }]。座標は小数 1 桁、筆圧は 2 桁に丸める
// （画面で見分けの付かない桁を落として、ノートのファイルを太らせない）

const round = (value: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

export function serializeStrokes(strokes: readonly InkStroke[]): string {
  if (strokes.length === 0) return "";
  return JSON.stringify(
    strokes.map((s) => ({
      c: s.color,
      w: s.width,
      p: s.points.flatMap((pt) => [round(pt.x, 1), round(pt.y, 1), round(pt.p, 2)]),
    })),
  );
}

/** 文字列から筆跡を読む。壊れた入力は捨て、読めた筆跡だけを返す（ノートを開けなくしない） */
export function parseStrokes(text: unknown): InkStroke[] {
  if (typeof text !== "string" || text.trim() === "") return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: InkStroke[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { c, w, p } = item as { c?: unknown; w?: unknown; p?: unknown };
    if (typeof c !== "string" || typeof w !== "number" || !Number.isFinite(w) || !Array.isArray(p)) continue;
    const points: InkPoint[] = [];
    for (let i = 0; i + 2 < p.length; i += 3) {
      const [x, y, pr] = [p[i], p[i + 1], p[i + 2]];
      if (![x, y, pr].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
      points.push({ x, y, p: Math.min(1, Math.max(0, pr)) });
    }
    if (points.length > 0) out.push({ color: c, width: w, points });
  }
  return out;
}

/** 欄の高さの下限・上限と、書き進めたときに伸ばす幅（CSS px） */
export const INK_MIN_HEIGHT = 280;
export const INK_MAX_HEIGHT = 6000;
const INK_GROW_MARGIN = 96;
const INK_GROW_STEP = 240;

/**
 * 書き進めて下の端に近づいたら、欄を伸ばす。今の高さで足りていれば同じ値を返す。
 * 筆跡のいちばん下から余白 96px を切ったら、240px ずつ足す（上限まで）
 */
export function grownHeight(strokes: readonly InkStroke[], height: number): number {
  const bounds = strokesBounds(strokes);
  const current = Math.min(INK_MAX_HEIGHT, Math.max(INK_MIN_HEIGHT, height));
  if (!bounds) return current;
  const bottom = bounds.y + bounds.height;
  let next = current;
  while (bottom > next - INK_GROW_MARGIN && next < INK_MAX_HEIGHT) next = Math.min(INK_MAX_HEIGHT, next + INK_GROW_STEP);
  return next;
}

// ── 紙の縮尺（つまんで縮めると、同じ欄の中で広い紙に書ける） ──

/** いちばん縮めたときの縮尺（紙の幅が欄の 2.5 倍になる） */
export const INK_MIN_ZOOM = 0.4;
/** 等倍に近ければ等倍に吸い付ける幅 */
const ZOOM_SNAP = 0.06;

/**
 * いま大きくできる上限。書いた線が欄の右にはみ出して見えなくなる縮尺には戻さない
 * （横には送れないので、見えない線を作らない）。線が欄の幅に収まっていれば等倍まで
 */
export function maxZoomFor(strokes: readonly InkStroke[], viewWidth: number, margin = 16): number {
  const bounds = strokesBounds(strokes);
  if (!bounds || viewWidth <= 0) return 1;
  const right = bounds.x + bounds.width + margin;
  if (right <= viewWidth) return 1;
  return Math.max(INK_MIN_ZOOM, Math.floor((viewWidth / right) * 100) / 100);
}

/** 縮尺を使える範囲に収める（小数 2 桁。等倍の近くは等倍にする） */
export function clampZoom(zoom: number, max = 1): number {
  if (!Number.isFinite(zoom)) return Math.min(1, max);
  const top = Math.min(1, Math.max(INK_MIN_ZOOM, max));
  const snapped = Math.abs(zoom - 1) <= ZOOM_SNAP ? 1 : zoom;
  return Math.round(Math.min(top, Math.max(INK_MIN_ZOOM, snapped)) * 100) / 100;
}

/** 縮めても欄の見た目の高さが最小を下回らないよう、紙の高さを決める（紙の単位） */
export function paperHeightFor(height: number, zoom: number): number {
  return Math.min(INK_MAX_HEIGHT, Math.max(height, Math.ceil(INK_MIN_HEIGHT / zoom)));
}

/** 2 点の間の長さ */
export function distanceBetween(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

