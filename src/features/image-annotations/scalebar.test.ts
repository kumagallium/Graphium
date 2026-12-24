// @vitest-environment jsdom
// スケールバー: 消毒・棒の長さの提案・比率・当たり判定・書き出しの SVG
import { describe, it, expect } from "vitest";
import {
  formatScalebarNumber,
  hitTest,
  moveAnnotation,
  niceScaleLength,
  sanitizeAnnotations,
  scalebarLabel,
  scalebarLayout,
  scalebarRatio,
  calibrationRatio,
  fieldWidthFromCalibration,
} from "./geometry";
import { buildAnnotationSvg } from "./annotation-svg";
import { collectAnnotationText } from "./collect-text";
import type { ScalebarAnnotation } from "./types";

const bar = (o: Record<string, unknown> = {}) => ({
  id: "sb",
  kind: "scalebar",
  color: "white",
  x: 0.05,
  y: 0.9,
  value: 500,
  unit: "nm",
  fieldWidth: 2500,
  ...o,
});

const sb = (o: Partial<ScalebarAnnotation> = {}): ScalebarAnnotation => bar(o) as unknown as ScalebarAnnotation;

describe("スケールバーの消毒", () => {
  it("正しい値は通る（箱は付けたときだけ）", () => {
    const [a] = sanitizeAnnotations([bar({ box: "black" })]);
    expect(a).toEqual({ id: "sb", kind: "scalebar", color: "white", x: 0.05, y: 0.9, value: 500, unit: "nm", fieldWidth: 2500, box: "black" });
    const [b] = sanitizeAnnotations([bar({ box: "red" })]);
    expect("box" in b).toBe(false);
  });
  it("単位は許可リスト。um・μ は µm に読み、許可外は捨てる", () => {
    expect((sanitizeAnnotations([bar({ unit: "um" })])[0] as ScalebarAnnotation).unit).toBe("µm");
    expect((sanitizeAnnotations([bar({ unit: "μm" })])[0] as ScalebarAnnotation).unit).toBe("µm");
    expect((sanitizeAnnotations([bar({ unit: "Å" })])[0] as ScalebarAnnotation).unit).toBe("Å");
    expect(sanitizeAnnotations([bar({ unit: "km" })])).toEqual([]);
    expect(sanitizeAnnotations([bar({ unit: undefined })])).toEqual([]);
  });
  it("value・fieldWidth は有限の正の数・上限 1e9・value <= fieldWidth。外れたら捨てる", () => {
    for (const bad of [
      { value: 0 },
      { value: -1 },
      { value: Infinity },
      { value: NaN },
      { value: "500" },
      { fieldWidth: 0 },
      { fieldWidth: -5 },
      { fieldWidth: 2e9, value: 1 },
      { value: 3000 },
    ]) {
      expect(sanitizeAnnotations([bar(bad)])).toEqual([]);
    }
    // 等しい（棒が画像の幅いっぱい）は通る
    expect(sanitizeAnnotations([bar({ value: 2500 })])).toHaveLength(1);
    expect(sanitizeAnnotations([bar({ value: 1e9, fieldWidth: 1e9 })])).toHaveLength(1);
  });
  it("x は棒の右端が枠に収まるよう丸める。y は 0〜1", () => {
    const [a] = sanitizeAnnotations([bar({ x: 0.95, y: 3 })]) as ScalebarAnnotation[];
    expect(a.x).toBeCloseTo(0.8); // 比率 0.2
    expect(a.y).toBe(1);
    const [b] = sanitizeAnnotations([bar({ x: -2 })]) as ScalebarAnnotation[];
    expect(b.x).toBe(0);
    expect(sanitizeAnnotations([bar({ x: "a" })])).toEqual([]);
  });
});

describe("niceScaleLength", () => {
  it("幅の 15〜25% に入る 1・2・5 × 10^k を返す", () => {
    expect(niceScaleLength(2.5)).toBe(0.5);
    expect(niceScaleLength(100)).toBe(20);
    expect(niceScaleLength(1000)).toBe(200);
    expect(niceScaleLength(10)).toBe(2);
    expect(niceScaleLength(0.05)).toBe(0.01);
    for (const fw of [1, 2.5, 3, 7, 13, 42, 250, 8000, 0.37, 1e6]) {
      const v = niceScaleLength(fw);
      const mantissa = v / 10 ** Math.floor(Math.log10(v));
      expect([1, 2, 5]).toContain(Math.round(mantissa * 1e6) / 1e6);
    }
  });
  it("窓に入る候補があれば必ず窓の中", () => {
    for (const fw of [2.5, 4, 10, 25, 40, 100, 6]) {
      const v = niceScaleLength(fw);
      expect(v / fw).toBeGreaterThanOrEqual(0.15 - 1e-9);
      expect(v / fw).toBeLessThanOrEqual(0.25 + 1e-9);
    }
  });
  it("窓に入る候補が無いとき（幅 3.5 など）は 20% に近い値", () => {
    expect(niceScaleLength(3.5)).toBe(0.5);
  });
  it("不正な幅は 1", () => {
    for (const bad of [0, -3, NaN, Infinity]) expect(niceScaleLength(bad)).toBe(1);
  });
});

describe("棒の長さと文字", () => {
  it("比率 = value / fieldWidth", () => {
    expect(scalebarRatio({ value: 500, fieldWidth: 2500 })).toBeCloseTo(0.2);
    expect(scalebarRatio({ value: 5, fieldWidth: 5 })).toBe(1);
    expect(scalebarRatio({ value: 0, fieldWidth: 5 })).toBe(0);
    const L = scalebarLayout(sb(), 1000, 500);
    expect(L.bar.w).toBeCloseTo(200);
    expect(L.bar.x).toBeCloseTo(50);
    // 棒の下端が y
    expect(L.bar.y + L.bar.h).toBeCloseTo(450);
  });
  it("文字は「値 単位」。指数表記にしない", () => {
    expect(scalebarLabel({ value: 500, unit: "nm" })).toBe("500 nm");
    // 1 より小さい値は 1 つ下の単位で書く（論文の図の書き方）
    expect(scalebarLabel({ value: 0.5, unit: "µm" })).toBe("500 nm");
    expect(scalebarLabel({ value: 0.2, unit: "mm" })).toBe("200 µm");
    expect(scalebarLabel({ value: 0.0005, unit: "mm" })).toBe("500 nm");
    expect(scalebarLabel({ value: 2, unit: "µm" })).toBe("2 µm");
    expect(scalebarLabel({ value: 0.5, unit: "Å" })).toBe("0.5 Å");
    expect(formatScalebarNumber(1e-7)).toBe("0.0000001");
    expect(formatScalebarNumber(1e9)).toBe("1000000000");
  });
});

describe("スケールバーの当たり判定・移動", () => {
  const W = 1000;
  const H = 500;
  it("棒の上と文字の箱の上で当たり、離れた所は外れる", () => {
    const a = sb();
    expect(hitTest(a, 0.15, 0.9 - 0.004 / 1, W, H)).toBe(true); // 棒
    const L = scalebarLayout(a, W, H);
    expect(hitTest(a, L.label.cx / W, (L.label.y + L.label.fs / 2) / H, W, H)).toBe(true); // 文字
    expect(hitTest(a, 0.7, 0.5, W, H)).toBe(false);
    expect(hitTest(a, 0.15, 0.97, W, H)).toBe(false);
  });
  it("動かしても棒の右端が枠からはみ出さない", () => {
    const m = moveAnnotation(sb({ x: 0.7 }), 0.5, -2) as ScalebarAnnotation;
    expect(m.x).toBeCloseTo(0.8);
    expect(m.y).toBe(0);
    expect((moveAnnotation(sb(), -1, 0) as ScalebarAnnotation).x).toBe(0);
  });
});

describe("書き出しの SVG", () => {
  const W = 800;
  const H = 400;
  it("棒（塗りつぶした長方形）と文字が入る。文字は textContent", () => {
    const svg = buildAnnotationSvg(document, [sb()], W, H);
    const rects = svg.querySelectorAll("rect");
    expect(rects).toHaveLength(1);
    expect(Number(rects[0].getAttribute("width"))).toBeCloseTo(160);
    expect(rects[0].getAttribute("fill")).toBe("#FFFFFF");
    const text = svg.querySelector("text")!;
    expect(text.textContent).toBe("500 nm");
    expect(text.getAttribute("text-anchor")).toBe("middle");
    // 文字は棒の中央の上
    expect(Number(text.getAttribute("x"))).toBeCloseTo(0.05 * W + 80);
    expect(Number(text.getAttribute("y"))).toBeLessThan(0.9 * H);
  });
  it("箱があれば背景の長方形が先に入り、同色の文字は反対色になる", () => {
    const svg = buildAnnotationSvg(document, [sb({ box: "white" })], W, H);
    const rects = svg.querySelectorAll("rect");
    expect(rects).toHaveLength(2);
    expect(rects[0].getAttribute("fill")).toBe("#FFFFFF");
    expect(svg.querySelector("text")!.getAttribute("fill")).toBe("#000000");
  });
  it("要素は create だけで作られ、取得先の要素は無い", () => {
    const svg = buildAnnotationSvg(document, [sb({ box: "black" })], W, H);
    expect(svg.querySelector("image, foreignObject, use, script")).toBeNull();
  });
});

describe("検索の索引", () => {
  it("スケールバーの文字は索引に入れない", () => {
    expect(collectAnnotationText({ imageAnnotations: { b: [bar()] } })).toBeUndefined();
  });
});

describe("点検で直したところ（極小の値）", () => {
  it("極小の画像の幅・棒は読み込みで捨て、提案の計算も終わる", async () => {
    const { sanitizeAnnotations, niceScaleLength } = await import("./geometry");
    const tiny = sanitizeAnnotations([
      { kind: "scalebar", x: 0.1, y: 0.9, value: 5e-324, unit: "nm", fieldWidth: 5e-324, color: "black" },
      { kind: "scalebar", x: 0.1, y: 0.9, value: 1e-300, unit: "nm", fieldWidth: 1e9, color: "black" },
      { kind: "scalebar", x: 0.1, y: 0.9, value: 0.01, unit: "nm", fieldWidth: 1e3, color: "black" },
    ]);
    expect(tiny).toEqual([]);
    expect(niceScaleLength(5e-324)).toBe(1);
    expect(niceScaleLength(1e-323)).toBe(1);
    expect(niceScaleLength(2.5)).toBeCloseTo(0.5);
  });
});

describe("なぞって校正", () => {
  it("横のドラッグは、横幅の比をそのまま返す", () => {
    expect(calibrationRatio({ x: 0.1, y: 0.9 }, { x: 0.35, y: 0.9 }, 800, 600)).toBeCloseTo(0.25);
  });

  it("縦・斜めのドラッグは、縦横比を考えて表示の長さで測る", () => {
    // 縦長の枠（幅 400 × 高さ 800）で縦に 0.25 = 200px = 幅の半分
    expect(calibrationRatio({ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.35 }, 400, 800)).toBeCloseTo(0.5);
    // 3-4-5 の斜め: 800×600 の枠で横 240px・縦 320px → 400px
    expect(calibrationRatio({ x: 0, y: 0 }, { x: 0.3, y: 320 / 600 }, 800, 600)).toBeCloseTo(0.5);
  });

  it("枠の大きさを変えても（同じ縦横比なら）同じ値", () => {
    const a = calibrationRatio({ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.6 }, 800, 600);
    expect(calibrationRatio({ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.6 }, 400, 300)).toBeCloseTo(a);
  });

  it("画像の幅は 長さ ÷ 比", () => {
    expect(fieldWidthFromCalibration(5, 0.25)).toBe(20);
    expect(fieldWidthFromCalibration(10, 0.3)).toBe(33.3333);
  });

  it("使えない値は null", () => {
    expect(fieldWidthFromCalibration(0, 0.5)).toBeNull();
    expect(fieldWidthFromCalibration(5, 0)).toBeNull();
    expect(fieldWidthFromCalibration(1e9, 0.01)).toBeNull();
    expect(calibrationRatio({ x: 0, y: 0 }, { x: 1, y: 1 }, 0, 100)).toBe(0);
  });
});
