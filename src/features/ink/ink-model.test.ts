import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRESSURE,
  INK_MAX_HEIGHT,
  INK_MIN_HEIGHT,
  grownHeight,
  parseStrokes,
  serializeStrokes,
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
  INK_MIN_ZOOM,
  clampZoom,
  maxZoomFor,
  paperHeightFor,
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
    const name = inkFileName("手書き", new Date(2026, 11, 21, 9, 5, 7));
    expect(name).toBe("手書き 2026-12-21 09.05.07.png");
    expect(name).not.toContain(":");
  });
});

describe("筆跡を文字列にする", () => {
  const strokes: InkStroke[] = [
    { color: "#1f2328", width: 2.2, points: [{ x: 10.04, y: 20.06, p: 0.512 }, { x: 30, y: 40, p: 1 }] },
    { color: "#c0392b", width: 4.5, points: [{ x: 5, y: 6, p: 0.5 }] },
  ];

  it("往復で形が戻る（座標は小数 1 桁、筆圧は 2 桁に丸める）", () => {
    const back = parseStrokes(serializeStrokes(strokes));
    expect(back).toEqual([
      { color: "#1f2328", width: 2.2, points: [{ x: 10, y: 20.1, p: 0.51 }, { x: 30, y: 40, p: 1 }] },
      { color: "#c0392b", width: 4.5, points: [{ x: 5, y: 6, p: 0.5 }] },
    ]);
  });

  it("筆跡が無ければ空文字。空文字・壊れた文字列・配列でないものは空の筆跡", () => {
    expect(serializeStrokes([])).toBe("");
    expect(parseStrokes("")).toEqual([]);
    expect(parseStrokes("{broken")).toEqual([]);
    expect(parseStrokes('{"c":"#000"}')).toEqual([]);
    expect(parseStrokes(42)).toEqual([]);
  });

  it("壊れた筆跡・点は捨て、読めた分だけ返す。筆圧は 0〜1 に収める", () => {
    const text = JSON.stringify([
      { c: "#000", w: 2, p: [1, 2, 5, "x", 4, 0.5, 7, 8, -1] },
      { c: 1, w: 2, p: [1, 2, 0.5] },
      { c: "#000", w: 2, p: [] },
      null,
    ]);
    expect(parseStrokes(text)).toEqual([
      { color: "#000", width: 2, points: [{ x: 1, y: 2, p: 1 }, { x: 7, y: 8, p: 0 }] },
    ]);
  });
});

describe("欄を下に伸ばす", () => {
  const at = (y: number): InkStroke[] => [{ color: "#000", width: 2, points: [{ x: 10, y, p: 0.5 }] }];

  it("筆跡が無い・下に余白があるときは伸ばさない。下限より小さい高さは下限にする", () => {
    expect(grownHeight([], 280)).toBe(280);
    expect(grownHeight(at(100), 280)).toBe(280);
    expect(grownHeight([], 50)).toBe(INK_MIN_HEIGHT);
  });

  it("下の端に近づいたら 240px ずつ伸ばす", () => {
    expect(grownHeight(at(200), 280)).toBe(520);
    expect(grownHeight(at(700), 280)).toBe(1000);
  });

  it("上限で止まる", () => {
    expect(grownHeight(at(99999), 280)).toBe(INK_MAX_HEIGHT);
  });
});

describe("紙の縮尺", () => {
  const line = (x2: number) => [{ color: "#000", width: 2, points: [{ x: 10, y: 10, p: 0.5 }, { x: x2, y: 20, p: 0.5 }] }];

  it("範囲に収め、等倍の近くは等倍にする", () => {
    expect(clampZoom(0.1)).toBe(INK_MIN_ZOOM);
    expect(clampZoom(1.8)).toBe(1);
    expect(clampZoom(0.96)).toBe(1);
    expect(clampZoom(0.613)).toBe(0.61);
    expect(clampZoom(0.9, 0.5)).toBe(0.5);
  });

  it("線が欄の右にはみ出す縮尺には戻さない", () => {
    expect(maxZoomFor([], 600)).toBe(1);
    expect(maxZoomFor(line(500), 600)).toBe(1);
    // 右端 1184 + 余白 16 = 1200 → 600 / 1200
    expect(maxZoomFor(line(1183), 600)).toBe(0.5);
  });

  it("縮めても欄の見た目の高さが最小を下回らないよう、紙を高くする", () => {
    expect(paperHeightFor(280, 1)).toBe(280);
    expect(paperHeightFor(280, 0.5)).toBe(560);
    expect(paperHeightFor(900, 0.5)).toBe(900);
  });
});

