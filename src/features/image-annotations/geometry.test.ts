import { describe, it, expect } from "vitest";
import {
  sanitizeAnnotations,
  moveAnnotation,
  moveArrowEnd,
  resizeShape,
  hitTest,
  isTooSmall,
  textFontPx,
  strokePx,
  pickTopmost,
} from "./geometry";
import type { ArrowAnnotation, ShapeAnnotation, TextAnnotation } from "./types";

describe("sanitizeAnnotations", () => {
  it("配列でなければ空", () => {
    expect(sanitizeAnnotations(null)).toEqual([]);
    expect(sanitizeAnnotations("x")).toEqual([]);
    expect(sanitizeAnnotations({})).toEqual([]);
  });
  it("形の違う要素は捨てる", () => {
    const r = sanitizeAnnotations([
      null,
      1,
      { kind: "star", x: 0, y: 0 },
      { kind: "arrow", x1: 0, y1: 0 },
      { kind: "text", x: "a", y: 0, text: "t" },
      { kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2, id: "a", color: "red" },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe("rect");
  });
  it("座標を 0〜1 に丸め、未知の色は red、id を振る", () => {
    const [a] = sanitizeAnnotations([{ kind: "arrow", x1: -1, y1: 2, x2: 0.5, y2: NaN, color: "pink" }]);
    expect(a).toBeUndefined(); // NaN は数値として不正なので捨てる
    const [b] = sanitizeAnnotations([{ kind: "arrow", x1: -1, y1: 2, x2: 0.5, y2: 0.5, color: "pink" }]) as ArrowAnnotation[];
    expect(b.x1).toBe(0);
    expect(b.y1).toBe(1);
    expect(b.color).toBe("red");
    expect(b.id.length).toBeGreaterThan(0);
  });
  it("文字は 500 字で切り、空は捨てる", () => {
    const [t] = sanitizeAnnotations([{ kind: "text", x: 0, y: 0, text: "あ".repeat(900), id: "t" }]) as TextAnnotation[];
    expect(t.text).toHaveLength(500);
    expect(t.size).toBe("m");
    expect(sanitizeAnnotations([{ kind: "text", x: 0, y: 0, text: "" }])).toEqual([]);
  });
  it("要素は最大 200 個", () => {
    const many = Array.from({ length: 300 }, () => ({ kind: "arrow", x1: 0, y1: 0, x2: 1, y2: 1 }));
    expect(sanitizeAnnotations(many)).toHaveLength(200);
  });
  it("w/h が負なら正規化し、id の重複は振り直す", () => {
    const r = sanitizeAnnotations([
      { kind: "ellipse", x: 0.5, y: 0.5, w: -0.2, h: -0.1, id: "same" },
      { kind: "ellipse", x: 0.1, y: 0.1, w: 0.1, h: 0.1, id: "same" },
    ]) as ShapeAnnotation[];
    expect(r[0].x).toBeCloseTo(0.3);
    expect(r[0].y).toBeCloseTo(0.4);
    expect(r[0].w).toBeCloseTo(0.2);
    expect(r[0].h).toBeCloseTo(0.1);
    expect(r[0].id).not.toBe(r[1].id);
  });
});

describe("移動・リサイズ", () => {
  const rect: ShapeAnnotation = { id: "r", color: "red", kind: "rect", x: 0.2, y: 0.2, w: 0.3, h: 0.3 };
  it("範囲外にはみ出さない", () => {
    const m = moveAnnotation(rect, 2, -2) as ShapeAnnotation;
    expect(m.x + m.w).toBeCloseTo(1);
    expect(m.y).toBeCloseTo(0);
    expect(m.w).toBeCloseTo(0.3);
  });
  it("矢印は形を保って動く", () => {
    const a: ArrowAnnotation = { id: "a", color: "red", kind: "arrow", x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.3 };
    const m = moveAnnotation(a, -1, 0) as ArrowAnnotation;
    expect(m.x1).toBeCloseTo(0);
    expect(m.x2).toBeCloseTo(0.4);
  });
  it("矢印の端点を動かす", () => {
    const a: ArrowAnnotation = { id: "a", color: "red", kind: "arrow", x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.3 };
    const m = moveArrowEnd(a, 2, 1.5, 0.9);
    expect(m.x2).toBe(1);
    expect(m.y2).toBe(0.9);
    expect(m.x1).toBe(0.1);
  });
  it("角で大きさ変更（反対の角は固定、反転もできる）", () => {
    const s = resizeShape(rect, "se", 0.8, 0.6);
    expect(s).toMatchObject({ x: 0.2, y: 0.2 });
    expect(s.w).toBeCloseTo(0.6);
    const f = resizeShape(rect, "se", 0.1, 0.1);
    expect(f.x).toBeCloseTo(0.1);
    expect(f.w).toBeCloseTo(0.1);
  });
});

describe("当たり判定", () => {
  const W = 400;
  const H = 300;
  it("矢印は線分との距離", () => {
    const a: ArrowAnnotation = { id: "a", color: "red", kind: "arrow", x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 };
    expect(hitTest(a, 0.5, 0.5, W, H)).toBe(true);
    expect(hitTest(a, 0.5, 0.52, W, H)).toBe(true);
    expect(hitTest(a, 0.5, 0.9, W, H)).toBe(false);
  });
  it("四角は縁で当たり、中央の空きでは当たらない", () => {
    const s: ShapeAnnotation = { id: "s", color: "red", kind: "rect", x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
    expect(hitTest(s, 0.2, 0.5, W, H)).toBe(true);
    expect(hitTest(s, 0.5, 0.5, W, H)).toBe(false);
  });
  it("円は縁で当たる", () => {
    const s: ShapeAnnotation = { id: "s", color: "red", kind: "ellipse", x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
    expect(hitTest(s, 0.5, 0.2, W, H)).toBe(true);
    expect(hitTest(s, 0.5, 0.5, W, H)).toBe(false);
  });
  it("文字はおおよその箱", () => {
    const t: TextAnnotation = { id: "t", color: "red", kind: "text", x: 0.1, y: 0.1, text: "気泡", size: "m" };
    expect(hitTest(t, 0.12, 0.12, W, H)).toBe(true);
    expect(hitTest(t, 0.9, 0.9, W, H)).toBe(false);
  });
  it("手前の要素が優先される", () => {
    const a: ShapeAnnotation = { id: "a", color: "red", kind: "rect", x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const b: ShapeAnnotation = { ...a, id: "b" };
    expect(pickTopmost([a, b], 0.2, 0.4, W, H)?.id).toBe("b");
    expect(pickTopmost([a, b], 0.9, 0.9, W, H)).toBeNull();
  });
});

describe("小さすぎる判定・寸法", () => {
  it("短いドラッグは作らない", () => {
    expect(isTooSmall({ id: "a", color: "red", kind: "arrow", x1: 0.5, y1: 0.5, x2: 0.505, y2: 0.5 })).toBe(true);
    expect(isTooSmall({ id: "a", color: "red", kind: "rect", x: 0, y: 0, w: 0.005, h: 0.005 })).toBe(true);
    expect(isTooSmall({ id: "a", color: "red", kind: "rect", x: 0, y: 0, w: 0.2, h: 0.005 })).toBe(false);
  });
  it("文字・線は幅に比例し、最小値がある", () => {
    expect(textFontPx("m", 1000)).toBeCloseTo(40);
    expect(textFontPx("s", 100)).toBe(11);
    expect(strokePx(100)).toBe(1.5);
    expect(strokePx(1000)).toBeCloseTo(4);
  });
});
