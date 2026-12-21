import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRESSURE,
  distanceToSegment,
  eraseAt,
  exportLayout,
  inkFileName,
  isTooClose,
  normalizePressure,
  strokeHit,
  strokesBounds,
  widthAt,
  type InkStroke,
} from "./ink-model";

const line = (x1: number, y1: number, x2: number, y2: number, width = 2): InkStroke => ({
  color: "#000",
  width,
  points: [
    { x: x1, y: y1, p: 0.5 },
    { x: x2, y: y2, p: 0.5 },
  ],
});

describe("筆圧と太さ", () => {
  it("筆圧 0.5 で基準の太さになり、強いほど太い", () => {
    expect(widthAt(4, 0.5)).toBeCloseTo(4);
    expect(widthAt(4, 1)).toBeGreaterThan(widthAt(4, 0.5));
    expect(widthAt(4, 0)).toBeGreaterThan(0);
  });

  it("範囲の外・数でない筆圧でも太さが壊れない", () => {
    expect(widthAt(4, 5)).toBe(widthAt(4, 1));
    expect(widthAt(4, -1)).toBe(widthAt(4, 0));
    expect(widthAt(4, Number.NaN)).toBeCloseTo(4);
  });

  it("ペン以外と、筆圧 0 を返すペンは一定の筆圧にする", () => {
    expect(normalizePressure("mouse", 0.9)).toBe(DEFAULT_PRESSURE);
    expect(normalizePressure("touch", 0)).toBe(DEFAULT_PRESSURE);
    expect(normalizePressure("pen", 0)).toBe(DEFAULT_PRESSURE);
    expect(normalizePressure("pen", 0.8)).toBe(0.8);
    expect(normalizePressure("pen", 3)).toBe(1);
  });
});

describe("点の間引き", () => {
  it("最初の点は捨てない", () => {
    expect(isTooClose(undefined, { x: 0, y: 0, p: 0.5 })).toBe(false);
  });
  it("ほぼ同じ場所の点は捨て、離れた点は残す", () => {
    expect(isTooClose({ x: 10, y: 10, p: 0.5 }, { x: 10.1, y: 10.1, p: 0.9 })).toBe(true);
    expect(isTooClose({ x: 10, y: 10, p: 0.5 }, { x: 11, y: 10, p: 0.5 })).toBe(false);
  });
});

describe("筆跡の範囲", () => {
  it("筆跡が無ければ null", () => {
    expect(strokesBounds([])).toBeNull();
    expect(strokesBounds([{ color: "#000", width: 2, points: [] }])).toBeNull();
  });
  it("線の太さの分だけ外へ広がる", () => {
    const b = strokesBounds([line(10, 20, 110, 20, 4)])!;
    expect(b.x).toBeCloseTo(8);
    expect(b.y).toBeCloseTo(18);
    expect(b.width).toBeCloseTo(104);
    expect(b.height).toBeCloseTo(4);
  });
});

describe("消しゴム", () => {
  it("線分までの距離", () => {
    const a = { x: 0, y: 0, p: 0.5 };
    const b = { x: 10, y: 0, p: 0.5 };
    expect(distanceToSegment(5, 3, a, b)).toBeCloseTo(3);
    expect(distanceToSegment(-4, 3, a, b)).toBeCloseTo(5);
    expect(distanceToSegment(3, 4, a, a)).toBeCloseTo(5);
  });
  it("線の途中に触れれば当たり、離れていれば当たらない", () => {
    const s = line(0, 0, 100, 0);
    expect(strokeHit(s, 50, 5, 6)).toBe(true);
    expect(strokeHit(s, 50, 30, 6)).toBe(false);
  });
  it("点だけの筆跡（タップの跡）にも当たる", () => {
    const dot: InkStroke = { color: "#000", width: 2, points: [{ x: 5, y: 5, p: 0.5 }] };
    expect(strokeHit(dot, 8, 5, 4)).toBe(true);
    expect(strokeHit(dot, 30, 5, 4)).toBe(false);
  });
  it("触れた筆跡だけを除き、触れなければ同じ配列を返す", () => {
    const strokes = [line(0, 0, 100, 0), line(0, 50, 100, 50)];
    expect(eraseAt(strokes, 50, 0, 5)).toEqual([strokes[1]]);
    expect(eraseAt(strokes, 50, 25, 5)).toBe(strokes);
  });
});

describe("画像の切り出し", () => {
  const surface = { width: 800, height: 600 };
  it("筆跡が無ければ null", () => {
    expect(exportLayout([], surface)).toBeNull();
  });
  it("筆跡のまわりに余白を付け、2 倍の画素で出す", () => {
    const layout = exportLayout([line(100, 100, 300, 200, 2)], surface)!;
    expect(layout.crop.x).toBe(75);
    expect(layout.crop.y).toBe(75);
    expect(layout.crop.width).toBe(250);
    expect(layout.crop.height).toBe(150);
    expect(layout.scale).toBe(2);
    expect(layout.pixelWidth).toBe(500);
    expect(layout.pixelHeight).toBe(300);
  });
  it("余白は書く面からはみ出さない", () => {
    const layout = exportLayout([line(2, 2, 798, 598, 2)], surface)!;
    expect(layout.crop).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });
  it("長辺が上限を超えるときは倍率を下げる", () => {
    const layout = exportLayout([line(0, 0, 4000, 100, 2)], { width: 4000, height: 600 }, { maxEdge: 3200 })!;
    expect(Math.max(layout.pixelWidth, layout.pixelHeight)).toBeLessThanOrEqual(3200);
    expect(layout.scale).toBeLessThan(2);
  });
});

describe("素材のファイル名", () => {
  it("日付と時刻を付け、: を使わない", () => {
    const name = inkFileName("手書き", new Date(2026, 11, 21, 9, 5));
    expect(name).toBe("手書き 2026-12-21 09.05.png");
    expect(name).not.toContain(":");
  });
});
