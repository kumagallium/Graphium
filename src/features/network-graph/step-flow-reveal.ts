// 図の下の表が開くと枠が縮み、選んだ箱が表の下に隠れる。見える位置へ寄せる量を決める

export type RevealRect = { x: number; y: number; width: number; height: number };

/** 枠の端から残す余白（px） */
export const REVEAL_MARGIN = 8;

/** 1 軸ぶんの移動量。収まっていれば 0、枠より大きければ先頭を合わせる */
function shift(min: number, max: number, lo: number, hi: number): number {
  if (min < lo || max - min > hi - lo) return lo - min;
  if (max > hi) return hi - max;
  return 0;
}

/**
 * 選んだ箱（と次の箱）が見える視点を返す。すでに見えていれば null（動かさない）。
 * 倍率は変えない。次の箱まで枠に収まらない向きは、選んだ箱だけを優先する
 */
export function revealViewport(opts: {
  viewport: { x: number; y: number; zoom: number };
  frame: { width: number; height: number };
  target: RevealRect;
  next: RevealRect[];
  topClearance?: number;
  bottomClearance?: number;
}): { x: number; y: number; zoom: number } | null {
  const { viewport, frame, target, next } = opts;
  const { zoom } = viewport;
  const all = [target, ...next];
  const axis = (pos: "x" | "y", size: "width" | "height", offset: number, lo: number, hi: number) => {
    const toScreen = (v: number) => v * zoom + offset;
    let min = toScreen(Math.min(...all.map((r) => r[pos])));
    let max = toScreen(Math.max(...all.map((r) => r[pos] + r[size])));
    if (max - min > hi - lo) {
      min = toScreen(target[pos]);
      max = toScreen(target[pos] + target[size]);
    }
    return shift(min, max, lo, hi);
  };
  const dx = axis("x", "width", viewport.x, REVEAL_MARGIN, frame.width - REVEAL_MARGIN);
  const top = Math.max(REVEAL_MARGIN, opts.topClearance ?? 0);
  const bottom = Math.max(REVEAL_MARGIN, opts.bottomClearance ?? 0);
  const dy = axis("y", "height", viewport.y, top, frame.height - bottom);
  if (dx === 0 && dy === 0) return null;
  return { x: viewport.x + dx, y: viewport.y + dy, zoom };
}
