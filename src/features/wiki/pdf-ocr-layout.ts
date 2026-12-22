// スキャン PDF のページ画像を、読む順の領域に分ける（純関数）。
//
// 文字認識のエンジン（Tesseract・PP-OCR）はどちらも、ページ全体を「上から 1 行ずつ」並べる。
// 論文の 2 段組みでは、左の段と右の段の同じ高さの行が 1 行につながり、文が読めなくなる
// （スキャンした古い論文で実際に起きた）。そこで OCR の前に、段の間の縦の白い帯（段間）を探し、
// 「全幅の帯（題・著者・要旨など）」と「左右の段に分かれた帯」に切り分けて、
// 全幅 → 左の段 → 右の段 の順に読む。
//
// 判定は画素だけで行う（文字は読まない）:
// 1. ページ中央付近（幅の 35〜65%）で、墨の行が最も少ない縦の帯を段間の候補にする
// 2. 墨のある行の多くがその帯を避けていれば 2 段組みとみなす
// 3. 1 行（墨の行のひと続き）ごとに、段間をまたぐか（全幅）またがないか（段）を決め、
//    同じ種類の行のひと続きを 1 つの帯にまとめる

export type PageRegion = { x: number; y: number; width: number; height: number };

/** 段間の帯の半幅（ページ幅に対する比）。単語の間の空白（これより狭い）では段と見なさない */
const GUTTER_HALF_WIDTH = 0.01;
/** 段間を探す範囲（ページ幅に対する比） */
const GUTTER_SEARCH_FROM = 0.35;
const GUTTER_SEARCH_TO = 0.65;
/** 墨のある行のうち、段間の帯を避けている行がこれ以上なら 2 段組み */
const MIN_SPLIT_ROW_RATIO = 0.4;
/** これより低い帯は読まない（ごみ・罫線） */
const MIN_REGION_HEIGHT = 6;

/**
 * ink: 幅 width × 高さ height の画素ごとの墨（1 = 墨・0 = 白）。行優先
 * 2 段組みでなければ、ページ全体を 1 つの領域で返す。
 */
export function planPageRegions(ink: Uint8Array, width: number, height: number): PageRegion[] {
  const whole: PageRegion[] = [{ x: 0, y: 0, width, height }];
  if (width < 20 || height < 20) return whole;

  // 行ごとの墨の累積和（区間に墨があるかを O(1) で引く）
  const rowHasInk = new Uint8Array(height);
  const prefix = new Uint32Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const base = y * (width + 1);
    for (let x = 0; x < width; x++) {
      sum += ink[y * width + x] ? 1 : 0;
      prefix[base + x + 1] = sum;
    }
    rowHasInk[y] = sum > 0 ? 1 : 0;
  }
  const inkIn = (y: number, x0: number, x1: number): boolean => {
    const a = Math.max(0, x0);
    const b = Math.min(width, x1);
    if (b <= a) return false;
    const base = y * (width + 1);
    return prefix[base + b] - prefix[base + a] > 0;
  };

  let inkRows = 0;
  for (let y = 0; y < height; y++) inkRows += rowHasInk[y];
  if (inkRows === 0) return whole;

  // 1. 段間の候補: 帯に墨のある行が最も少ない x
  const half = Math.max(2, Math.round(width * GUTTER_HALF_WIDTH));
  let bestX = -1;
  let bestCount = Infinity;
  for (let x = Math.round(width * GUTTER_SEARCH_FROM); x <= Math.round(width * GUTTER_SEARCH_TO); x++) {
    let count = 0;
    for (let y = 0; y < height; y++) {
      if (rowHasInk[y] && inkIn(y, x - half, x + half + 1)) count++;
    }
    if (count < bestCount) {
      bestCount = count;
      bestX = x;
    }
  }
  if (bestX < 0) return whole;

  // 2. 帯を避けていて、左右の両方に墨がある行が十分あれば 2 段組み
  const crosses = (y: number) => inkIn(y, bestX - half, bestX + half + 1);
  let splitRows = 0;
  for (let y = 0; y < height; y++) {
    if (rowHasInk[y] && !crosses(y) && inkIn(y, 0, bestX - half) && inkIn(y, bestX + half + 1, width)) splitRows++;
  }
  if (splitRows < inkRows * MIN_SPLIT_ROW_RATIO) return whole;

  // 3. 行（墨の行のひと続き）ごとに全幅か段かを決め、同じ種類のひと続きを帯にまとめる
  type Band = { top: number; bottom: number; split: boolean };
  const bands: Band[] = [];
  let y = 0;
  while (y < height) {
    if (!rowHasInk[y]) { y++; continue; }
    const top = y;
    let full = false;
    while (y < height && rowHasInk[y]) {
      if (crosses(y)) full = true;
      y++;
    }
    const split = !full;
    const last = bands[bands.length - 1];
    if (last && last.split === split) last.bottom = y;
    else bands.push({ top, bottom: y, split });
  }

  // 帯の境目は、前後の帯の間の白い行の真ん中にする（字の上下を切らない）
  const regions: PageRegion[] = [];
  for (let i = 0; i < bands.length; i++) {
    const top = i === 0 ? 0 : Math.floor((bands[i - 1].bottom + bands[i].top) / 2);
    const bottom = i === bands.length - 1 ? height : Math.floor((bands[i].bottom + bands[i + 1].top) / 2);
    const h = bottom - top;
    if (h < MIN_REGION_HEIGHT) continue;
    if (bands[i].split) {
      regions.push({ x: 0, y: top, width: bestX, height: h });
      regions.push({ x: bestX, y: top, width: width - bestX, height: h });
    } else {
      regions.push({ x: 0, y: top, width, height: h });
    }
  }
  return regions.length > 0 ? regions : whole;
}
