import { describe, it, expect } from "vitest";
import {
  nextShapeFill,
  nextTextBox,
  textColorOnBox,
  sanitizeAnnotations,
  moveAnnotation,
  moveArrowEnd,
  resizeShape,
  hitTest,
  isTooSmall,
  textFontPx,
  strokePx,
  dashArray,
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
      { kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2, id: "a", color: "vermillion" },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe("rect");
  });
  it("座標を 0〜1 に丸め、未知の色は朱（vermillion）、id を振る", () => {
    const [a] = sanitizeAnnotations([{ kind: "arrow", x1: -1, y1: 2, x2: 0.5, y2: NaN, color: "pink" }]);
    expect(a).toBeUndefined(); // NaN は数値として不正なので捨てる
    const [b] = sanitizeAnnotations([{ kind: "arrow", x1: -1, y1: 2, x2: 0.5, y2: 0.5, color: "pink" }]) as ArrowAnnotation[];
    expect(b.x1).toBe(0);
    expect(b.y1).toBe(1);
    expect(b.color).toBe("vermillion");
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
  it("文字は 20 行までで切り、空白・改行だけの文字は捨てる", () => {
    const r = sanitizeAnnotations([
      { kind: "text", x: 0, y: 0, text: "\n".repeat(499) + "a" },
      { kind: "text", x: 0, y: 0, text: "   \n\t " },
      { kind: "text", x: 0, y: 0, text: Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n") },
    ]) as TextAnnotation[];
    // 1 つ目は 20 行に切ると改行だけになるので捨てる。2 つ目も空白だけなので捨てる
    expect(r).toHaveLength(1);
    expect(r[0].text.split("\n")).toHaveLength(20);
  });
  it("足し算で溢れる大きさでも幅・高さは負にならない", () => {
    const r = sanitizeAnnotations([
      { kind: "rect", x: 1e308, y: 1e308, w: 1e308, h: 1e308 },
      { kind: "ellipse", x: 0.5, y: 0.5, w: -1e308, h: -1e308 },
    ]) as ShapeAnnotation[];
    for (const a of r) {
      expect(a.w).toBeGreaterThanOrEqual(0);
      expect(a.h).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(1);
      expect(a.y + a.h).toBeLessThanOrEqual(1);
    }
    expect(r[1]).toMatchObject({ x: 0, y: 0, w: 0.5, h: 0.5 });
  });
  it("振り直す id は並び順から決まる（開くたびに変わらない）", () => {
    const input = [
      { kind: "arrow", x1: 0, y1: 0, x2: 1, y2: 1 },
      { kind: "arrow", x1: 0, y1: 0, x2: 1, y2: 1, id: "dup" },
      { kind: "arrow", x1: 0, y1: 0, x2: 1, y2: 1, id: "dup" },
    ];
    expect(sanitizeAnnotations(input).map((a) => a.id)).toEqual(sanitizeAnnotations(input).map((a) => a.id));
    expect(new Set(sanitizeAnnotations(input).map((a) => a.id)).size).toBe(3);
  });
  it("塗りは tint / solid だけを残し、知らない値は枠だけ", () => {
    const r = sanitizeAnnotations([
      { kind: "rect", x: 0, y: 0, w: 0.2, h: 0.2, fill: "tint" },
      { kind: "ellipse", x: 0, y: 0, w: 0.2, h: 0.2, fill: "url(#x)" },
      { kind: "arrow", x1: 0, y1: 0, x2: 1, y2: 1, fill: "tint" },
      { kind: "rect", x: 0, y: 0, w: 0.2, h: 0.2, fill: "solid" },
    ]);
    expect(r[0]).toMatchObject({ fill: "tint" });
    expect("fill" in r[1]).toBe(false);
    expect("fill" in r[2]).toBe(false);
    expect(r[3]).toMatchObject({ fill: "solid" });
  });
  it("文字の背景は white / black だけを残す", () => {
    const r = sanitizeAnnotations([
      { kind: "text", x: 0, y: 0, text: "Al K", box: "white" },
      { kind: "text", x: 0, y: 0, text: "Ti L", box: "black" },
      { kind: "text", x: 0, y: 0, text: "x", box: "red" },
      { kind: "rect", x: 0, y: 0, w: 0.2, h: 0.2, box: "white" },
    ]);
    expect(r[0]).toMatchObject({ box: "white" });
    expect(r[1]).toMatchObject({ box: "black" });
    expect("box" in r[2]).toBe(false);
    expect("box" in r[3]).toBe(false);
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

describe("塗り・文字の背景の切り替え", () => {
  it("塗りは 枠だけ → 薄く → 塗りつぶし → 枠だけ", () => {
    expect(nextShapeFill(undefined)).toBe("tint");
    expect(nextShapeFill("none")).toBe("tint");
    expect(nextShapeFill("tint")).toBe("solid");
    expect(nextShapeFill("solid")).toBe("none");
  });
  it("文字の背景は なし → 白 → 黒 → なし", () => {
    expect(nextTextBox(undefined)).toBe("white");
    expect(nextTextBox("white")).toBe("black");
    expect(nextTextBox("black")).toBeUndefined();
  });
  it("箱と同じ色の文字は反対の色にし、ほかはそのまま", () => {
    expect(textColorOnBox("white", "white")).toBe("black");
    expect(textColorOnBox("black", "black")).toBe("white");
    expect(textColorOnBox("black", "white")).toBe("black");
    expect(textColorOnBox("vermillion", "black")).toBe("vermillion");
    expect(textColorOnBox("white", undefined)).toBe("white");
  });
  it("塗りつぶした図形も内側で当たる", () => {
    const r: ShapeAnnotation = { id: "r", color: "black", kind: "rect", x: 0.2, y: 0.2, w: 0.6, h: 0.6, fill: "solid" };
    expect(hitTest(r, 0.5, 0.5, 1000, 600)).toBe(true);
  });
});

describe("移動・リサイズ", () => {
  const rect: ShapeAnnotation = { id: "r", color: "vermillion", kind: "rect", x: 0.2, y: 0.2, w: 0.3, h: 0.3 };
  it("範囲外にはみ出さない", () => {
    const m = moveAnnotation(rect, 2, -2) as ShapeAnnotation;
    expect(m.x + m.w).toBeCloseTo(1);
    expect(m.y).toBeCloseTo(0);
    expect(m.w).toBeCloseTo(0.3);
  });
  it("矢印は形を保って動く", () => {
    const a: ArrowAnnotation = { id: "a", color: "vermillion", kind: "arrow", x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.3 };
    const m = moveAnnotation(a, -1, 0) as ArrowAnnotation;
    expect(m.x1).toBeCloseTo(0);
    expect(m.x2).toBeCloseTo(0.4);
  });
  it("矢印の端点を動かす", () => {
    const a: ArrowAnnotation = { id: "a", color: "vermillion", kind: "arrow", x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.3 };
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
    const a: ArrowAnnotation = { id: "a", color: "vermillion", kind: "arrow", x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 };
    expect(hitTest(a, 0.5, 0.5, W, H)).toBe(true);
    expect(hitTest(a, 0.5, 0.52, W, H)).toBe(true);
    expect(hitTest(a, 0.5, 0.9, W, H)).toBe(false);
  });
  it("四角は縁で当たり、中央の空きでは当たらない", () => {
    const s: ShapeAnnotation = { id: "s", color: "vermillion", kind: "rect", x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
    expect(hitTest(s, 0.2, 0.5, W, H)).toBe(true);
    expect(hitTest(s, 0.5, 0.5, W, H)).toBe(false);
  });
  it("円は縁で当たる", () => {
    const s: ShapeAnnotation = { id: "s", color: "vermillion", kind: "ellipse", x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
    expect(hitTest(s, 0.5, 0.2, W, H)).toBe(true);
    expect(hitTest(s, 0.5, 0.5, W, H)).toBe(false);
  });
  it("薄く塗った四角・円は内側でも当たり、外では当たらない", () => {
    const r: ShapeAnnotation = { id: "r", color: "blue", kind: "rect", x: 0.2, y: 0.2, w: 0.6, h: 0.6, fill: "tint" };
    const e: ShapeAnnotation = { ...r, id: "e", kind: "ellipse" };
    expect(hitTest(r, 0.5, 0.5, W, H)).toBe(true);
    expect(hitTest(e, 0.5, 0.5, W, H)).toBe(true);
    expect(hitTest(r, 0.05, 0.05, W, H)).toBe(false);
    expect(hitTest(e, 0.22, 0.22, W, H)).toBe(false);
  });
  it("文字はおおよその箱", () => {
    const t: TextAnnotation = { id: "t", color: "vermillion", kind: "text", x: 0.1, y: 0.1, text: "気泡", size: "m" };
    expect(hitTest(t, 0.12, 0.12, W, H)).toBe(true);
    expect(hitTest(t, 0.9, 0.9, W, H)).toBe(false);
  });
  it("手前の要素が優先される", () => {
    const a: ShapeAnnotation = { id: "a", color: "vermillion", kind: "rect", x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const b: ShapeAnnotation = { ...a, id: "b" };
    expect(pickTopmost([a, b], 0.2, 0.4, W, H)?.id).toBe("b");
    expect(pickTopmost([a, b], 0.9, 0.9, W, H)).toBeNull();
  });
});

describe("小さすぎる判定・寸法", () => {
  it("短いドラッグは作らない", () => {
    expect(isTooSmall({ id: "a", color: "vermillion", kind: "arrow", x1: 0.5, y1: 0.5, x2: 0.505, y2: 0.5 })).toBe(true);
    expect(isTooSmall({ id: "a", color: "vermillion", kind: "rect", x: 0, y: 0, w: 0.005, h: 0.005 })).toBe(true);
    expect(isTooSmall({ id: "a", color: "vermillion", kind: "rect", x: 0, y: 0, w: 0.2, h: 0.005 })).toBe(false);
  });
  it("文字・線は幅に比例し、最小値がある", () => {
    expect(textFontPx("m", 1000)).toBeCloseTo(30);
    expect(textFontPx("s", 100)).toBe(11);
    expect(strokePx(100)).toBe(1.25);
    expect(strokePx(1000)).toBeCloseTo(2.5);
  });
});

describe("線の太さ・破線", () => {
  it("細は 0.6 倍（最小 1px）・標準はそのまま・太は 1.8 倍（最小 2px）", () => {
    expect(strokePx(1000)).toBeCloseTo(2.5);
    expect(strokePx(1000, "thin")).toBeCloseTo(1.5);
    expect(strokePx(1000, "bold")).toBeCloseTo(4.5);
    expect(strokePx(100, "thin")).toBe(1);
    expect(strokePx(100, "bold")).toBe(2.25);
    expect(strokePx(10, "bold")).toBe(2.25);
    expect(strokePx(100, undefined)).toBe(1.25);
  });
  it("破線は太さに比例する", () => {
    expect(dashArray("dashed", 2)).toBe("8 6");
    expect(dashArray(undefined, 2)).toBeUndefined();
  });
  it("太い線は縁の当たり判定が広い", () => {
    const thin: ShapeAnnotation = { id: "a", color: "vermillion", kind: "rect", x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    const bold: ShapeAnnotation = { ...thin, weight: "bold" };
    // 縁から外へ 12px（幅 2000 → 標準 tol 10、太 tol 18）
    const px = 0.2 - 12 / 2000;
    expect(hitTest(thin, px, 0.4, 2000, 1000)).toBe(false);
    expect(hitTest(bold, px, 0.4, 2000, 1000)).toBe(true);
  });
});

describe("太さ・矢印の形・破線の消毒", () => {
  it("知っている値だけ残し、知らない値は項目ごと落とす", () => {
    const [arrow, rect, ell] = sanitizeAnnotations([
      { id: "a", kind: "arrow", color: "blue", x1: 0, y1: 0, x2: 1, y2: 1, head: "both", weight: "bold", dash: "dashed" },
      { id: "b", kind: "rect", color: "blue", x: 0, y: 0, w: 0.5, h: 0.5, weight: "thin", dash: "dotted" },
      { id: "c", kind: "ellipse", color: "blue", x: 0, y: 0, w: 0.5, h: 0.5, weight: "huge", dash: 3 },
    ]);
    expect(arrow).toMatchObject({ head: "both", weight: "bold", dash: "dashed" });
    expect(rect).toMatchObject({ weight: "thin" });
    expect("dash" in rect).toBe(false);
    expect("weight" in ell).toBe(false);
    expect("dash" in ell).toBe(false);
  });
  it("既定のとき項目を書かない", () => {
    const [arrow] = sanitizeAnnotations([
      { id: "a", kind: "arrow", color: "blue", x1: 0, y1: 0, x2: 1, y2: 1, head: "one", weight: "normal", dash: "solid" },
    ]);
    expect("head" in arrow).toBe(false);
    expect("weight" in arrow).toBe(false);
    expect("dash" in arrow).toBe(false);
  });
});

describe("XML で使えない文字と、ノート全体の消毒", () => {
  it("文字の注釈から制御文字・U+FFFE/FFFF・対の無いサロゲートを取り除く（改行とタブは残す）", async () => {
    const { sanitizeAnnotations, stripXmlInvalidChars } = await import("./geometry");
    const dirty = "A\u0000B\u0008C\u000BD\u000CE\u001FF￾G￿H\uD800I\uDC00J\tK\nL😀";
    expect(stripXmlInvalidChars(dirty)).toBe("ABCDEFGHIJ\tK\nL😀");
    const [a] = sanitizeAnnotations([{ id: "t", kind: "text", color: "black", x: 0.1, y: 0.1, text: dirty, size: "m" }]);
    expect(a.kind === "text" && a.text).toBe("ABCDEFGHIJ\tK\nL😀");
    // 制御文字だけの文字は、取り除いたあとに空になるので捨てる
    expect(sanitizeAnnotations([{ id: "t", kind: "text", color: "black", x: 0, y: 0, text: "\u0000\u0001", size: "m" }])).toEqual([]);
  });

  it("sanitizeAnnotationMap は __proto__ を除き、ノート全体の上限で切る", async () => {
    const { sanitizeAnnotationMap, MAX_ANNOTATIONS_PER_NOTE } = await import("./geometry");
    const item = (i: number) => ({ id: `a${i}`, kind: "arrow", color: "blue", x1: 0, y1: 0, x2: 1, y2: 1 });
    const many = Array.from({ length: 200 }, (_, i) => item(i));
    const snap: Record<string, unknown> = JSON.parse('{"__proto__": [{"kind":"arrow","x1":0,"y1":0,"x2":1,"y2":1}]}');
    for (let b = 0; b < 15; b++) snap[`b${b}`] = many;
    const out = sanitizeAnnotationMap(snap);
    expect(Object.keys(out)).not.toContain("__proto__");
    expect(Object.values(out).reduce((n, v) => n + v.length, 0)).toBe(MAX_ANNOTATIONS_PER_NOTE);
    expect(sanitizeAnnotationMap("x")).toEqual({});
    expect(sanitizeAnnotationMap([many])).toEqual({});
  });
});
