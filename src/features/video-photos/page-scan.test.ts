import { describe, expect, it } from "vitest";
import { findGutter, inkSimilarity, PageScanner, steadyGutters, type ScanFrame } from "./page-scan";

const W = 160;
const H = 120;
/** 番号ごとに違う位置に文字の線がある紙。dx でノートのずれをまねる */
const page = (n: number, dx = 0): Float32Array => {
  const g = new Float32Array(W * H).fill(220);
  let seed = n * 7919 + 1;
  for (let i = 0; i < 60; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const x = 30 + (seed % 90) + dx;
    const y = 30 + (Math.floor(seed / 97) % 60);
    for (let k = 0; k < 8; k++) g[y * W + x + k] = 60;
  }
  return g;
};
const frame = (time: number, gray: Float32Array, over: Partial<ScanFrame> = {}): ScanFrame => ({
  time, gray, width: W, height: H, skin: 0.05, sharpness: 100, ...over,
});
/** めくっている途中: 手が写り、明るさも変わる */
const turning = (time: number) => frame(time, new Float32Array(W * H).fill(120 + (time * 10) % 60), { skin: 0.3 });

const run = (frames: ScanFrame[]) => {
  const s = new PageScanner();
  return [...frames.flatMap((f) => s.push(f)), ...s.finish()];
};

describe("PageScanner", () => {
  it("止まっている見開きを 1 枚ずつ、いちばん鮮明なコマで拾う", () => {
    const events = run([
      turning(0),
      frame(1, page(1)), frame(1.2, page(1)), frame(1.4, page(1), { sharpness: 300 }), frame(1.6, page(1)),
      turning(2), turning(2.2),
      frame(3, page(2)), frame(3.2, page(2)), frame(3.4, page(2)),
    ]);
    expect(events.map((e) => [e.type, e.index, e.time])).toEqual([["found", 0, 1.4], ["found", 1, 3.2]]);
  });

  it("途中でノートがずれても同じ見開きは増やさず、鮮明なほうに替える", () => {
    const events = run([
      turning(0),
      frame(1, page(1)), frame(1.2, page(1)), frame(1.4, page(1)),
      turning(2),
      frame(3, page(1, 6)), frame(3.2, page(1, 6), { sharpness: 200 }), frame(3.4, page(1, 6)),
    ]);
    expect(events.map((e) => [e.type, e.index, e.time])).toEqual([["found", 0, 1.2], ["better", 0, 3.2]]);
  });

  it("手が写っている間は、止まっていても拾わない", () => {
    const hand = { skin: 0.2 };
    expect(run([
      turning(0), frame(0.2, page(3)), turning(0.4),
      frame(1, page(1), hand), frame(1.2, page(1), hand), frame(1.4, page(1), hand), frame(1.6, page(1), hand),
    ])).toEqual([]);
  });

  it("違うページの文字は似ていない", () => {
    expect(inkSimilarity(page(1), page(2), W, H)).toBeLessThan(0.35);
    expect(inkSimilarity(page(1), page(1), W, H)).toBeCloseTo(1);
  });
});

describe("綴じ目", () => {
  it("中央の近くの暗い筋を見つける", () => {
    const g = new Float32Array(400 * 200).fill(200);
    for (let y = 0; y < 200; y++) for (let x = 206; x < 209; x++) g[y * 400 + x] = 120;
    const found = findGutter(g, 400, 200);
    expect(found?.left).toBeCloseTo(207 / 400, 2);
    expect(found?.right).toBeCloseTo(207 / 400, 2);
  });
  it("筋が無ければ null", () => {
    expect(findGutter(new Float32Array(400 * 200).fill(200), 400, 200)).toBeNull();
  });
  it("1 枚だけ外れたものと見つからなかったものは、全体の位置にそろえる", () => {
    const g = { left: 0.51, right: 0.52 };
    expect(steadyGutters([g, g, { left: 0.45, right: 0.46 }, null, g])).toEqual([g, g, g, g, g]);
    expect(steadyGutters([null])).toEqual([{ left: 0.5, right: 0.5 }]);
  });
});
