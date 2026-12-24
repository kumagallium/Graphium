// AI が答えた行の位置を、写真に写っているインクの行へ合わせ直す。
// モデルによっては行の間隔を等しいと決めて数えるので、行の詰まった写真や傾いた写真では下へ行くほどずれる。
// 写真の側から行を見つけ、AI の答えが何行ぶんずれているかを推定して動かす。行を見つけられないときは AI の答えのまま返す。
// 重みは、フォントの写真 10 枚と実物の手書き 7 枚で、もともと合っているモデルの答えを崩さない組み合わせを選んだ。

import type { LineBox } from "./page-lines";

/** 明るさだけの画像（0 = 黒） */
export type GrayImage = { data: Uint8Array | Uint8ClampedArray; width: number; height: number };

type Box = NonNullable<LineBox>;
/** 傾きを戻した座標でのインクの行。y は基準の x での高さ */
type Row = { y: number; left: number; right: number };
/** 傾き。写真の上端と下端で違ってよい（斜めから撮った紙） */
type Slope = { top: number; bottom: number };

/** 計算に使う長辺の画素数。写真はこの大きさにそろえてから渡す */
export const SNAP_EDGE = 1333;
/** 左端がこれ以上離れた書き込みは、別の列として数える（余白のメモ・日付の欄） */
const COLUMN_GAP = 0.1;
const MIN_LINES = 3;
/** 行の間隔が AI の枠の高さのこの倍を超える列（日付だけの欄など）は、行がまばらで数えられないので動かさない */
const MAX_SPARSE = 2.5;
/** 上端と下端の傾きの差をどこまで試すか。行を数えるときは狭く、枠に付ける傾きを決めるときは広く取る */
const ROW_SPREAD = 0.06;
const TILT_SPREAD = 0.22;
/** 枠に付ける傾きでは、上端と下端の差が大きい候補ほど少し不利にする（まっすぐな紙で差が出すぎない） */
const TILT_SPREAD_COST = 0.5;
/** ずれを探す範囲（上下に何行ぶんまで）と、1 行を何段に刻むか */
const MAX_DRIFT = 12;
const DRIFT_STEPS = 5;
/** 費用の重み: インクの行からの離れ・行の長さの違い・ずれの変化（1 行ぶん）・ずれの大きさ（1 行ぶん）・間隔の伸び縮み */
const [AWAY_COST, WIDTH_COST, CHANGE_COST, FAR_COST, STRETCH_COST] = [1, 1, 2, 0.1, 1];
/** 行の間隔の読み違いとして試す倍率 */
const STRETCHES = Array.from({ length: 21 }, (_, k) => 1 + (k - 10) * 0.03);

/** 縦横それぞれ、窓の中の最大（sign = 1）か最小（sign = -1）を取る */
function slide(src: Float32Array, w: number, h: number, r: number, sign: 1 | -1): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = -Infinity;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, sign * src[y * w + k]);
      tmp[y * w + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const from = Math.max(0, y - r);
    const to = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let m = -Infinity;
      for (let k = from; k <= to; k++) m = Math.max(m, tmp[k * w + x]);
      out[y * w + x] = sign * m;
    }
  }
  return out;
}

/** 周りの紙より暗い細い線の点。罫線・紙の端・図の長い線・小さなごみは除く */
export function findInk(img: GrayImage): { xs: Int32Array; ys: Int32Array } {
  const { width: w, height: h } = img;
  const src = Float32Array.from(img.data);
  // 閉処理（最大 → 最小）で線を消した紙との差。暗い机のような広い暗がりは残らない
  const paper = slide(slide(src, w, h, 9, 1), w, h, 9, -1);
  const diff = new Float32Array(src.length);
  const hist = new Uint32Array(256);
  for (let i = 0; i < src.length; i++) {
    diff[i] = paper[i] - src[i];
    hist[Math.max(0, Math.min(255, Math.round(diff[i])))]++;
  }
  let seen = 0;
  let strong = 255;
  while (strong > 0 && (seen += hist[strong]) < src.length * 0.005) strong--;
  const threshold = Math.max(25, strong * 0.4);
  // つながった点ごとに大きさを見る
  const mark = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) mark[i] = diff[i] > threshold ? 1 : 0;
  const stack: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (let s = 0; s < mark.length; s++) {
    if (mark[s] !== 1) continue;
    const part: number[] = [];
    stack.push(s);
    mark[s] = 2;
    let [x0, x1, y0, y1] = [w, 0, h, 0];
    while (stack.length > 0) {
      const p = stack.pop()!;
      part.push(p);
      const px = p % w;
      const py = (p - px) / w;
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [px + dx, py + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || mark[ny * w + nx] !== 1) continue;
          mark[ny * w + nx] = 2;
          stack.push(ny * w + nx);
        }
      }
    }
    const [cw, ch] = [x1 - x0 + 1, y1 - y0 + 1];
    if (part.length < 6 || ch > h * 0.08) continue;
    if (cw > w * 0.12 && part.length < cw * 5) continue;
    for (const p of part) {
      xs.push(p % w);
      ys.push(Math.floor(p / w));
    }
  }
  return { xs: Int32Array.from(xs), ys: Int32Array.from(ys) };
}

const slopeAt = (s: Slope, y: number, h: number) => s.top + ((s.bottom - s.top) * y) / h;

/** 行の間がいちばんはっきり空く傾きを探す。spread は上端と下端の差の上限、cost は差の大きい候補の不利の強さ */
export function findSlope(ink: { xs: Int32Array; ys: Int32Array }, w: number, h: number, spread = ROW_SPREAD, cost = 0): Slope {
  const n = ink.xs.length;
  const step = Math.max(1, Math.floor(n / 20000));
  const pad = w;
  const score = (s: Slope) => {
    const bins = new Float32Array(h + pad * 2);
    for (let i = 0; i < n; i += step) {
      const y = ink.ys[i];
      bins[Math.max(0, Math.min(bins.length - 1, Math.round(y - (ink.xs[i] - w / 2) * slopeAt(s, y, h)) + pad))]++;
    }
    // 山の高さそのものでなく、隣との差で見る（濃い行 1 本に引っ張られない）
    let v = 0;
    for (let i = 2; i < bins.length; i++) v += Math.min(Math.abs(bins[i] - bins[i - 2]), 60 / step) ** 2;
    return v * (1 - cost * Math.abs(s.bottom - s.top));
  };
  let best: Slope = { top: 0, bottom: 0 };
  let top = -1;
  const visit = (s: Slope) => {
    const v = score(s);
    if (v > top) [top, best] = [v, s];
  };
  for (let a = -0.2; a <= 0.2001; a += 0.02) for (let d = -spread; d <= spread + 0.0001; d += 0.02) visit({ top: a - d / 2, bottom: a + d / 2 });
  for (const f of [0.01, 0.005]) {
    const c = best;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) visit({ top: c.top + a * f, bottom: c.bottom + b * f });
  }
  return best;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)];
};

/** 横の範囲 from〜to のインクを、傾きを戻した高さごとに集めて行にする */
export function findRows(ink: { xs: Int32Array; ys: Int32Array }, slope: Slope, w: number, h: number, from: number, to: number): Row[] {
  const ry: number[] = [];
  const rx: number[] = [];
  const pad = Math.ceil(w / 4);
  const bins = new Float32Array(h + pad * 2);
  for (let i = 0; i < ink.xs.length; i++) {
    const x = ink.xs[i];
    if (x < from || x > to) continue;
    const y = ink.ys[i] - (x - w / 2) * slopeAt(slope, ink.ys[i], h);
    ry.push(y);
    rx.push(x);
    const k = Math.round(y) + pad;
    if (k >= 0 && k < bins.length) bins[k]++;
  }
  if (ry.length < 30) return [];
  // ならしてから山を拾う
  const kernel = [0.06, 0.12, 0.2, 0.24, 0.2, 0.12, 0.06];
  const smooth = bins.map((_, i) => kernel.reduce((a, k, j) => a + k * (bins[i + j - 3] ?? 0), 0));
  const high = [...smooth].filter((v) => v > 1).sort((a, b) => a - b);
  const floor = 0.12 * (high[Math.floor(high.length * 0.9)] ?? 0);
  let peaks: number[] = [];
  for (let i = 1; i < smooth.length - 1; i++) {
    if (!(smooth[i] >= smooth[i - 1] && smooth[i] > smooth[i + 1] && smooth[i] > floor)) continue;
    const last = peaks[peaks.length - 1];
    if (last !== undefined) {
      let valley = Infinity;
      for (let k = last; k < i; k++) valley = Math.min(valley, smooth[k]);
      if (valley > 0.7 * Math.min(smooth[last], smooth[i])) {
        if (smooth[i] > smooth[last]) peaks[peaks.length - 1] = i;
        continue;
      }
    }
    peaks.push(i);
  }
  // 行の間隔の半分より近い山（漢字の上下・ルビのような書き足し）はまとめる
  const gap = median(peaks.slice(1).map((p, i) => p - peaks[i]));
  const merged: number[] = [];
  for (const p of peaks) {
    const last = merged[merged.length - 1];
    if (last !== undefined && p - last < gap * 0.55) {
      if (smooth[p] > smooth[last]) merged[merged.length - 1] = p;
    } else merged.push(p);
  }
  peaks = merged;
  return peaks.map((p) => {
    const inRow: number[] = [];
    for (let i = 0; i < ry.length; i++) if (Math.abs(ry[i] + pad - p) < gap * 0.35) inRow.push(rx[i]);
    inRow.sort((a, b) => a - b);
    return { y: p - pad, left: inRow[Math.floor(inRow.length * 0.01)] ?? from, right: inRow[Math.floor(inRow.length * 0.99)] ?? to };
  });
}

/** 左端の近い行どうしを 1 つの列にまとめる（番号の並びは元の順のまま） */
function groupColumns(boxes: LineBox[]): number[][] {
  const order = boxes.flatMap((b, i) => (b ? [{ i, x: b[0] }] : [])).sort((a, b) => a.x - b.x);
  const groups: { i: number; x: number }[][] = [];
  for (const o of order) {
    const g = groups[groups.length - 1];
    if (g && o.x - g[g.length - 1].x < COLUMN_GAP) g.push(o);
    else groups.push([o]);
  }
  return groups.map((g) => g.map((o) => o.i).sort((a, b) => a - b));
}

/** 表の行（Markdown の | で始まる行） */
const isTableRow = (line: string) => /^\s*\|/.test(line);

/**
 * 各行が写真の中でどのくらいの長さに見えるはずか（画素）。字の数に、1 字ぶんの幅を掛ける。
 * 表の行は、字の数ではなく表の幅で書かれる。字の数から見積もると、字の少ないセルの行が短い文の行に、
 * 文の行が表の行に似て見え、全体が 1 行ずれた（傾いた手描きの表のページ）。表のある列では、
 * 表の行は AI の枠の幅をそのまま使い、1 字ぶんの幅も文の行の枠から決める
 */
function lineWidths(text: string[], boxWidth: number[], rows: Row[]): number[] {
  const chars = text.map(textWidth);
  const table = text.map(isTableRow);
  if (!table.some(Boolean)) {
    const unit = median(rows.map((r) => r.right - r.left)) / median(chars);
    return chars.map((n) => n * unit);
  }
  const plain = chars.flatMap((n, i) => (table[i] ? [] : [{ n, px: boxWidth[i] }]));
  const unit = plain.length > 0 ? median(plain.map((p) => p.px)) / median(plain.map((p) => p.n)) : 0;
  return chars.map((n, i) => (table[i] ? boxWidth[i] : n * unit));
}

/** 字の数のおおよその幅。全角は半角の 2 つぶん */
function textWidth(line: string): number {
  const text = line.replace(/^\s*(#+|[-*]|\d+\.)\s+/, "").replace(/[*~`|\s]/g, "");
  let n = 0;
  for (const c of text) n += c.charCodeAt(0) > 0xff ? 2 : 1;
  return Math.max(1, n);
}

/**
 * AI の答えが何行ぶんずれているかを、行ごとに推定する。
 * ずれは行ごとにばらばらではなく、下へ行くほど少しずつ変わる。だから「動かした先にインクの行があり、
 * 行の長さも合う」ことと「前の行からずれがあまり変わらない」ことの両方がよい並びを選ぶ。
 * 行を 1 本見落としても、2 つの文が同じ行に並んでいても、あとの行は巻き込まれない
 */
function estimateDrift(at: number[], rows: Row[], width: number[], gap: number): { cost: number; drift: number[] } {
  const steps = Array.from({ length: MAX_DRIFT * 2 * DRIFT_STEPS + 1 }, (_, k) => k / DRIFT_STEPS - MAX_DRIFT);
  const own = at.map((y, i) =>
    steps.map((d) => {
      const r = nearest(rows, y + d * gap);
      const away = Math.min(1, Math.abs(r.y - y - d * gap) / (gap / 2));
      const len = Math.min(1, Math.abs(Math.log((r.right - r.left + 20) / (width[i] + 20))));
      return AWAY_COST * away + WIDTH_COST * (away < 1 ? len : 1) + FAR_COST * Math.abs(d);
    }),
  );
  let cost = own[0];
  const back: number[][] = [];
  for (let i = 1; i < at.length; i++) {
    // 前の行との間が空いているほど、ずれが変わりやすい
    const change = CHANGE_COST / Math.max(1, Math.sqrt(Math.abs(at[i] - at[i - 1]) / gap)) / DRIFT_STEPS;
    const from = steps.map((_, k) => k);
    const next = [...cost];
    for (let k = 1; k < next.length; k++) if (next[k - 1] + change < next[k]) [next[k], from[k]] = [next[k - 1] + change, from[k - 1]];
    for (let k = next.length - 2; k >= 0; k--) if (next[k + 1] + change < next[k]) [next[k], from[k]] = [next[k + 1] + change, from[k + 1]];
    back.push(from);
    cost = next.map((v, k) => v + own[i][k]);
  }
  const total = Math.min(...cost);
  let k = cost.indexOf(total);
  const out = [steps[k]];
  for (let i = at.length - 1; i > 0; i--) out.unshift(steps[(k = back[i - 1][k])]);
  return { cost: total, drift: out };
}

/**
 * 各行の高さ（傾きを戻した座標）を決める。行の間隔を一定の割合で読み違える答えもあるので、
 * 先頭の行を止めて全体を伸び縮みさせた候補も試し、いちばん無理のないものを採る
 */
function fitHeights(at: number[], rows: Row[], width: number[], gap: number): number[] {
  const top = Math.min(...at);
  let best = { cost: Infinity, heights: at };
  for (const s of STRETCHES) {
    const moved = at.map((y) => top + (y - top) * s);
    const { cost, drift } = estimateDrift(moved, rows, width, gap);
    const total = cost + STRETCH_COST * Math.abs(Math.log(s)) * at.length;
    if (total < best.cost) best = { cost: total, heights: moved.map((y, i) => y + drift[i] * gap) };
  }
  return best.heights;
}

/** 画素で答えたと見なす条件: 読み直すと枠のほとんどに字が入り、そのままでは入る枠が少ない */
const [PIXEL_COVER_MIN, ASKED_COVER_MAX, COVER_INK] = [0.9, 0.3, 12];

/** 枠の中に字のインクがある枠の割合 */
function inkCover(ink: { xs: Int32Array; ys: Int32Array }, w: number, h: number, boxes: Box[]): number {
  let hit = 0;
  for (const b of boxes) {
    const [x0, y0, x1, y1] = [b[0] * w, b[1] * h, (b[0] + b[2]) * w, (b[1] + b[3]) * h];
    let n = 0;
    for (let i = 0; i < ink.xs.length && n < COVER_INK; i++) if (ink.xs[i] >= x0 && ink.xs[i] <= x1 && ink.ys[i] >= y0 && ink.ys[i] <= y1) n++;
    if (n >= COVER_INK) hit++;
  }
  return boxes.length > 0 ? hit / boxes.length : 0;
}

/**
 * 0〜1000 の値で聞いたのに、送った写真の画素で答えるモデルがある（同じモデルでも、ページによって）。
 * そのままだと、縦が 2 倍の所を指すなど、ページ全体の枠が外れる。写真の字と照らして、画素として読み直したほうが
 * はっきり合うときだけ読み直す。photo は送った写真の画素数
 */
export function rereadPixelAnswer(
  ink: { xs: Int32Array; ys: Int32Array },
  w: number,
  h: number,
  boxes: LineBox[],
  photo: { width: number; height: number },
): LineBox[] {
  const [kx, ky] = [1000 / photo.width, 1000 / photo.height];
  // 1000 画素より小さい写真・ほぼ同じ大きさの写真では、2 つの読み方が区別できない
  if (!(kx <= 1 && ky <= 1 && Math.min(kx, ky) < 0.9)) return boxes;
  const reread = boxes.map((b): LineBox => (b ? [b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky] : null));
  const own = (v: LineBox[]) => v.filter((b): b is Box => b !== null);
  if (own(boxes).length < MIN_LINES) return boxes;
  return inkCover(ink, w, h, own(reread)) >= PIXEL_COVER_MIN && inkCover(ink, w, h, own(boxes)) <= ASKED_COVER_MAX ? reread : boxes;
}

const nearest = (rows: Row[], y: number) => rows.reduce((a, r) => (Math.abs(r.y - y) < Math.abs(a.y - y) ? r : a));

/** 書き起こしの各行の位置を、写真のインクの行に合わせ直す。photo（送った写真の画素数）があれば、画素で答えたページも読み直す */
export function snapLineBoxes(img: GrayImage, lines: string[], answered: LineBox[], photo?: { width: number; height: number }): LineBox[] {
  const { width: w, height: h } = img;
  const ink = findInk(img);
  if (ink.xs.length < 100) return answered;
  const boxes = photo ? rereadPixelAnswer(ink, w, h, answered, photo) : answered;
  const slope = findSlope(ink, w, h);
  const out = [...boxes];
  const groups = groupColumns(boxes);
  let found = false;
  for (const g of groups) {
    if (g.length < MIN_LINES) continue;
    const own = g.map((i) => boxes[i] as Box);
    const from = Math.min(...own.map((b) => b[0])) * w - w * 0.03;
    const nextLeft = Math.min(...groups.flatMap((o) => (o === g ? [] : o.map((i) => boxes[i]![0] * w))).filter((x) => x > from + w * 0.08));
    const to = Math.min(w, Math.max(...own.map((b) => b[0] + b[2])) * w + w * 0.04, nextLeft - w * 0.015);
    const rows = findRows(ink, slope, w, h, from, to);
    if (rows.length < MIN_LINES) continue;
    const gap = median(rows.slice(1).map((r, i) => r.y - rows[i].y));
    if (gap > MAX_SPARSE * median(own.map((b) => b[3] * h))) continue;
    found = true;
    const want = lineWidths(g.map((i) => lines[i]), own.map((b) => b[2] * w), rows);
    const at = own.map((b) => {
      const cy = (b[1] + b[3] / 2) * h;
      return cy - ((b[0] + b[2] / 2) * w - w / 2) * slopeAt(slope, cy, h);
    });
    const heights = fitHeights(at, rows, want.map((n) => Math.min(n, to - from)), gap);
    g.forEach((i, a) => {
      const [x, , bw] = own[a];
      const moved = heights[a];
      const r = nearest(rows, moved);
      const flat = Math.abs(r.y - moved) < gap * 0.35 ? r.y : moved;
      const dx = (x + bw / 2) * w - w / 2;
      // 傾きは高さで変わるので、写真の座標へ戻すときは近い値から 1 回詰める
      const y = flat + dx * slopeAt(slope, flat + dx * slopeAt(slope, flat, h), h);
      out[i] = [x, (y - gap / 2) / h, bw, gap / h];
    });
  }
  if (!found) return boxes;
  // 枠の傾きは別に決める。行を数える傾きを同じ広さで探すと、行の少ない写真で行の位置が悪くなった
  const tilt = findSlope(ink, w, h, TILT_SPREAD, TILT_SPREAD_COST);
  return out.map((b) => (b ? [b[0], b[1], b[2], b[3], slopeAt(tilt, (b[1] + b[3] / 2) * h, h)] : null));
}
