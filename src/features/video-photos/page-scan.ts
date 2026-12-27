// めくったページを拾う判定（画素の配列だけを扱い、DOM に触らない）。
// 「動きが小さく、手が写っていない区間」を 1 場面とし、隣の場面と文字の形が同じなら同じ見開きとみなす。
// しきい値は、実際のノートの動画 2 本（3 分・25〜26 見開き）で決めた。

/** 解析に使う、縮めた 1 コマ */
export type ScanFrame = {
  time: number;
  /** 明るさ（0〜255）。軽くぼかしてある */
  gray: Float32Array;
  width: number;
  height: number;
  /** 肌の色の画素の割合 */
  skin: number;
  /** 鮮明さ（大きいほど鮮明） */
  sharpness: number;
};

export type ScanEvent =
  | { type: "found"; index: number; time: number; similar: boolean; frame: ScanFrame }
  /** 同じ見開きの、もっと鮮明なコマが見つかった */
  | { type: "better"; index: number; time: number; frame: ScanFrame };

/** 直前のコマとの明るさの差の平均。これより小さければ止まっている */
const STILL_DIFF = 1.5;
/** 背景（机など）の分を引いた、肌の色の割合の上限 */
const HAND_RATIO = 0.004;
/** 止まっているコマがこれだけ続いたら場面とみなす */
const MIN_STILL_FRAMES = 2;
const SAME_PAGE = 0.6;
const MAYBE_SAME_PAGE = 0.35;

/** 縦横の箱型のぼかし（端は端の値を繰り返す） */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const n = 2 * r + 1;
  const clamp = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[o + clamp(i, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum / n;
      sum += src[o + clamp(x + r + 1, w - 1)] - src[o + clamp(x - r, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += tmp[clamp(i, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / n;
      sum += tmp[clamp(y + r + 1, h - 1) * w + x] - tmp[clamp(y - r, h - 1) * w + x];
    }
  }
  return out;
}

export function toGray(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }
  return out;
}

/** 1 コマを解析する。明るさは半分に縮めて持つ（鮮明さは縮める前で測る） */
export function analyzeFrame(rgba: Uint8ClampedArray, w: number, h: number, time: number): ScanFrame {
  const full = toGray(rgba);
  let sum = 0;
  let sq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = full[i - 1] + full[i + 1] + full[i - w] + full[i + w] - 4 * full[i];
      sum += v;
      sq += v * v;
      count++;
    }
  }
  const mean = count ? sum / count : 0;
  const width = w >> 1;
  const height = h >> 1;
  const small = new Float32Array(width * height);
  let skin = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 2 * y * w + 2 * x;
      const g = (full[i] + full[i + 1] + full[i + w] + full[i + w + 1]) / 4;
      small[y * width + x] = g;
      const red = (rgba[4 * i] + rgba[4 * (i + 1)] + rgba[4 * (i + w)] + rgba[4 * (i + w + 1)]) / 4;
      if (g > 30 && (red - g) * 0.713 + 128 > 146) skin++;
    }
  }
  return {
    time,
    gray: boxBlur(small, width, height, 1),
    width,
    height,
    skin: skin / (width * height),
    sharpness: count ? sq / count - mean * mean : 0,
  };
}

/** 紙の色や影を除いた、文字の成分 */
function inkOf(f: ScanFrame): Float32Array {
  const { width: w, height: h } = f;
  const base = boxBlur(boxBlur(f.gray, w, h, 5), w, h, 5);
  return base.map((v, i) => Math.max(0, v - f.gray[i] - 4));
}

/** 少しずらしながら比べた相関の最大（ノートが少し動いても同じ見開きと分かるように） */
export function inkSimilarity(a: Float32Array, b: Float32Array, w: number, h: number): number {
  const margin = 28;
  const at = (dx: number, dy: number, stride: number) => {
    let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let y = margin; y < h - margin; y += stride) {
      for (let x = margin; x < w - margin; x += stride) {
        const p = a[y * w + x];
        const q = b[(y + dy) * w + x + dx];
        n++; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
      }
    }
    const d = Math.sqrt((saa - (sa * sa) / n) * (sbb - (sb * sb) / n));
    return d > 0 ? (sab - (sa * sb) / n) / d : 0;
  };
  if (w <= 2 * margin || h <= 2 * margin) return 0;
  let best = { v: -1, dx: 0, dy: 0 };
  const search = (cx: number, cy: number, range: number, step: number, stride: number) => {
    let found = { v: -1, dx: cx, dy: cy };
    for (let dy = Math.max(-26, cy - range); dy <= Math.min(26, cy + range); dy += step) {
      for (let dx = Math.max(-26, cx - range); dx <= Math.min(26, cx + range); dx += step) {
        const v = at(dx, dy, stride);
        if (v > found.v) found = { v, dx, dy };
      }
    }
    return found;
  };
  best = search(0, 0, 24, 2, 3);
  best = search(best.dx, best.dy, 2, 1, 1);
  return best.v;
}

function grayDiff(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** 同じ場面を写したコマか（白いページは文字で比べられないので、明るさの差でも見る） */
export function sameScene(a: ScanFrame, b: ScanFrame): boolean {
  return grayDiff(a.gray, b.gray) < STILL_DIFF || inkSimilarity(inkOf(a), inkOf(b), a.width, a.height) > SAME_PAGE;
}

/** コマを時刻の順に渡すと、見つかった見開きを返す */
export class PageScanner {
  private prev: Float32Array | null = null;
  private run: { frames: number; best: ScanFrame } | null = null;
  private last: { ink: Float32Array; sharpness: number } | null = null;
  private count = 0;
  /** これまでの肌の色の割合（小さい順） */
  private skins: number[] = [];

  push(frame: ScanFrame): ScanEvent[] {
    let diff = Infinity;
    if (this.prev === frame.gray) diff = 0;
    else if (this.prev) {
      diff = grayDiff(frame.gray, this.prev);
    }
    this.prev = frame.gray;
    // 木の机のように背景が肌に近い色のときも、いつも写っている分は手とみなさない
    let lo = 0;
    for (let hi = this.skins.length; lo < hi; ) {
      const mid = (lo + hi) >> 1;
      if (this.skins[mid] < frame.skin) lo = mid + 1;
      else hi = mid;
    }
    this.skins.splice(lo, 0, frame.skin);
    const background = this.skins[Math.floor(this.skins.length * 0.1)];
    if (diff < STILL_DIFF && frame.skin - background < HAND_RATIO) {
      if (!this.run) this.run = { frames: 1, best: frame };
      else {
        this.run.frames++;
        if (frame.sharpness > this.run.best.sharpness) this.run.best = frame;
      }
      return [];
    }
    return this.finish();
  }

  /** 続いている場面を閉じる（動画の終わり・途中で止めたとき） */
  finish(): ScanEvent[] {
    const run = this.run;
    this.run = null;
    if (!run || run.frames < MIN_STILL_FRAMES) return [];
    const { best } = run;
    const ink = inkOf(best);
    const same = this.last ? inkSimilarity(this.last.ink, ink, best.width, best.height) : 0;
    if (this.last && same > SAME_PAGE) {
      if (best.sharpness <= this.last.sharpness) return [];
      this.last = { ink, sharpness: best.sharpness };
      return [{ type: "better", index: this.count - 1, time: best.time, frame: best }];
    }
    this.last = { ink, sharpness: best.sharpness };
    return [{ type: "found", index: this.count++, time: best.time, similar: same > MAYBE_SAME_PAGE, frame: best }];
  }
}

/**
 * 見開きの綴じ目の位置（0〜1、左から）。中央の近くで、上下それぞれの暗い谷を探す。
 * 見つからなければ null
 */
export function findGutter(gray: Float32Array, w: number, h: number): { left: number; right: number } | null {
  const x0 = Math.floor(w * 0.44);
  const x1 = Math.ceil(w * 0.56);
  if (x1 - x0 < 8) return null;
  const valley = (from: number, to: number) => {
    const y0 = Math.floor(h * from);
    const y1 = Math.max(y0 + 1, Math.floor(h * to));
    const line = new Float32Array(w);
    for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) line[x] += gray[y * w + x] / (y1 - y0);
    const base = boxBlur(line, w, 1, Math.max(2, Math.round(w * 0.02)));
    const fine = boxBlur(line, w, 1, 1);
    let best = { x: -1, depth: 1.5 };
    for (let x = x0; x < x1; x++) if (base[x] - fine[x] > best.depth) best = { x, depth: base[x] - fine[x] };
    return best.x;
  };
  const found = [valley(0.15, 0.3), valley(0.74, 0.89)].filter((x) => x >= 0);
  if (found.length === 0) return null;
  return { left: Math.min(...found) / w, right: Math.max(...found) / w };
}

/** 1 本の動画では綴じ目はほぼ動かないので、全体の中央値から外れたものは中央値に置き換える */
export function steadyGutters(found: ({ left: number; right: number } | null)[]): { left: number; right: number }[] {
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const ok = found.filter((g): g is { left: number; right: number } => g !== null);
  if (ok.length === 0) return found.map(() => ({ left: 0.5, right: 0.5 }));
  const mid = { left: median(ok.map((g) => g.left)), right: median(ok.map((g) => g.right)) };
  if (mid.left > mid.right) mid.left = mid.right;
  return found.map((g) =>
    g && Math.abs(g.left - mid.left) < 0.025 && Math.abs(g.right - mid.right) < 0.025 ? g : mid,
  );
}
