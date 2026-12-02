// 縦横の目盛りを等しくする（equal-aspect.ts）のテスト

import { describe, expect, it } from "vitest";
import { equalAspectRanges, EQUAL_ASPECT_PAD } from "./equal-aspect";

const free = (min: number, max: number) => ({ min: null, max: null, data: { min, max } });

describe("equalAspectRanges", () => {
  it("範囲の狭い方の軸を、中央を保って広げる（1 単位あたりの長さが等しくなる）", () => {
    // 枠は 400×200px。X は 0〜100、Y は 0〜10。1px あたりの値は X の方が大きい
    // （Y の範囲が狭い）ので、Y を広げて X に合わせる
    const r = equalAspectRanges({ plot: { width: 400, height: 200 }, x: free(0, 100), y: free(0, 10) })!;
    expect(r.x).toBeDefined();
    expect(r.y).toBeDefined();
    const xPerPx = (r.x!.max - r.x!.min) / 400;
    const yPerPx = (r.y!.max - r.y!.min) / 200;
    expect(yPerPx).toBeCloseTo(xPerPx, 10);
    // 中央は保つ
    expect((r.y!.min + r.y!.max) / 2).toBeCloseTo(5, 10);
    // 広げるだけ（データの範囲を切らない）
    expect(r.y!.min).toBeLessThanOrEqual(0);
    expect(r.y!.max).toBeGreaterThanOrEqual(10);
  });

  it("基準にする軸（広げない方）にはデータの範囲に余白を足す", () => {
    const r = equalAspectRanges({ plot: { width: 400, height: 200 }, x: free(0, 100), y: free(0, 10) })!;
    expect(r.x!.min).toBeCloseTo(-100 * EQUAL_ASPECT_PAD, 10);
    expect(r.x!.max).toBeCloseTo(100 * (1 + EQUAL_ASPECT_PAD), 10);
  });

  it("利用者が min/max を明示した軸は動かさない", () => {
    // 広げるべき軸（Y）が明示されている → 何もしない
    expect(
      equalAspectRanges({ plot: { width: 400, height: 200 }, x: free(0, 100), y: { min: 0, max: 10, data: { min: 0, max: 10 } } })
    ).toBeNull();
    // 片側だけの明示でも「明示した軸」
    expect(
      equalAspectRanges({ plot: { width: 400, height: 200 }, x: free(0, 100), y: { min: 0, max: null, data: { min: 0, max: 10 } } })
    ).toBeNull();
    // 基準側（X）が明示されていれば、その範囲のままで Y だけ広げる
    const r = equalAspectRanges({
      plot: { width: 400, height: 200 },
      x: { min: 0, max: 100, data: { min: 0, max: 100 } },
      y: free(0, 10),
    })!;
    expect(r.x).toBeUndefined();
    expect((r.y!.max - r.y!.min) / 200).toBeCloseTo(100 / 400, 10);
  });

  it("片側だけ明示した軸は、反対の端を決めて返す（ECharts の丸めで縮尺がずれない）", () => {
    const r = equalAspectRanges({
      plot: { width: 400, height: 200 },
      x: { min: -50, max: null, data: { min: -50, max: 50 } },
      y: free(0, 10),
    })!;
    expect(r.x!.min).toBe(-50);
    expect(r.x!.max).toBeCloseTo(50 + 100 * EQUAL_ASPECT_PAD, 10);
    expect((r.y!.max - r.y!.min) / 200).toBeCloseTo((r.x!.max - r.x!.min) / 400, 10);
  });

  it("両方とも明示なら何もしない", () => {
    expect(
      equalAspectRanges({
        plot: { width: 400, height: 200 },
        x: { min: 0, max: 100, data: null },
        y: { min: 0, max: 10, data: null },
      })
    ).toBeNull();
  });

  it("範囲が読めない・枠の寸法が無いときは何もしない", () => {
    expect(equalAspectRanges({ plot: { width: 0, height: 200 }, x: free(0, 1), y: free(0, 1) })).toBeNull();
    expect(equalAspectRanges({ plot: { width: 400, height: 200 }, x: free(5, 5), y: free(0, 1) })).toBeNull();
    expect(
      equalAspectRanges({ plot: { width: 400, height: 200 }, x: { min: null, max: null, data: null }, y: free(0, 1) })
    ).toBeNull();
  });

  it("すでに等しいときは何もしない", () => {
    // 余白込みで 11/400px = 5.5/200px
    expect(equalAspectRanges({ plot: { width: 400, height: 200 }, x: free(0, 10), y: free(0, 5) })).toBeNull();
  });
});
