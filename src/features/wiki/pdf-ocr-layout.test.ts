import { describe, expect, it } from "vitest";
import { planPageRegions } from "./pdf-ocr-layout";

const W = 200;
const H = 300;

/** 白いページに、矩形の墨（文字の行の代わり）を塗る */
function page(rects: [x0: number, y0: number, x1: number, y1: number][]): Uint8Array {
  const ink = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of rects) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ink[y * W + x] = 1;
  }
  return ink;
}

/** y0 から 2 段組みの行を n 行（行の高さ 4・行間 4）。左の段 10〜90、右の段 110〜190 */
function twoColumnLines(y0: number, n: number): [number, number, number, number][] {
  const r: [number, number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const y = y0 + i * 8;
    r.push([10, y, 90, y + 4], [110, y, 190, y + 4]);
  }
  return r;
}

describe("planPageRegions", () => {
  it("1 段組みのページは全体を 1 つの領域で返す", () => {
    const rects: [number, number, number, number][] = [];
    for (let i = 0; i < 30; i++) rects.push([10, 10 + i * 8, 190, 14 + i * 8]);
    expect(planPageRegions(page(rects), W, H)).toEqual([{ x: 0, y: 0, width: W, height: H }]);
  });

  it("題（全幅）の下が 2 段組みなら、全幅 → 左の段 → 右の段 の順に分ける", () => {
    const ink = page([
      [20, 10, 180, 20], // 題
      [10, 30, 190, 34], // 要旨（全幅の行）
      [10, 38, 190, 42],
      ...twoColumnLines(60, 25),
    ]);
    const regions = planPageRegions(ink, W, H);
    expect(regions).toHaveLength(3);
    const [head, left, right] = regions;
    expect(head).toMatchObject({ x: 0, y: 0, width: W });
    expect(head.y + head.height).toBeGreaterThan(42);
    expect(head.y + head.height).toBeLessThan(60);
    expect(left.x).toBe(0);
    expect(right.x).toBe(left.width);
    expect(left.width).toBeGreaterThan(90);
    expect(left.width).toBeLessThan(110);
    expect(left.y).toBe(right.y);
    expect(left.y + left.height).toBe(H);
  });

  it("段の途中に全幅の図があれば、上の段・図・下の段 の順に分ける", () => {
    const ink = page([...twoColumnLines(10, 12), [10, 120, 190, 160], ...twoColumnLines(170, 12)]);
    const regions = planPageRegions(ink, W, H);
    expect(regions.map((r) => (r.width === W ? "full" : r.x === 0 ? "left" : "right"))).toEqual([
      "left", "right", "full", "left", "right",
    ]);
  });

  it("単語の間の狭い空白は段間と見なさない", () => {
    // 全幅の行の真ん中に 2 画素の隙間（単語の間）
    const rects: [number, number, number, number][] = [];
    for (let i = 0; i < 30; i++) rects.push([10, 10 + i * 8, 99, 14 + i * 8], [101, 10 + i * 8, 190, 14 + i * 8]);
    expect(planPageRegions(page(rects), W, H)).toHaveLength(1);
  });

  it("白紙・小さすぎる画像は全体を返す", () => {
    expect(planPageRegions(new Uint8Array(W * H), W, H)).toEqual([{ x: 0, y: 0, width: W, height: H }]);
    expect(planPageRegions(new Uint8Array(100), 10, 10)).toEqual([{ x: 0, y: 0, width: 10, height: 10 }]);
  });
});
