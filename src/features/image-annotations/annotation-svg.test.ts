// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { buildAnnotationSvg, textBackdropRect, SVG_NS } from "./annotation-svg";
import { PALETTE, TINT_OPACITY, strokePx, textBoxPx } from "./geometry";
import type { ImageAnnotation, TextAnnotation } from "./types";

const W = 800;
const H = 400;

describe("buildAnnotationSvg", () => {
  it("viewBox は画像の表示の大きさ。要素は SVG の名前空間", () => {
    const svg = buildAnnotationSvg(document, [], W, H);
    expect(svg.namespaceURI).toBe(SVG_NS);
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${W} ${H}`);
  });

  it("矢印は線と頭（多角形）。色は PALETTE、太さは幅に比例", () => {
    const a: ImageAnnotation = { id: "a", kind: "arrow", color: "blue", x1: 0.1, y1: 0.1, x2: 0.6, y2: 0.5 };
    const svg = buildAnnotationSvg(document, [a], W, H);
    const line = svg.querySelector("line")!;
    expect(line.getAttribute("stroke")).toBe(PALETTE.blue.fill);
    expect(Number(line.getAttribute("stroke-width"))).toBeCloseTo(strokePx(W));
    expect(svg.querySelectorAll("polygon")).toHaveLength(1);
  });

  it("両向きの矢印は頭が 2 つ、頭なしは線だけ", () => {
    const both = buildAnnotationSvg(document, [{ id: "a", kind: "arrow", color: "black", x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.1, head: "both" }], W, H);
    expect(both.querySelectorAll("polygon")).toHaveLength(2);
    const none = buildAnnotationSvg(document, [{ id: "a", kind: "arrow", color: "black", x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.1, head: "none" }], W, H);
    expect(none.querySelectorAll("polygon")).toHaveLength(0);
  });

  it("長さ 0 の矢印は描かない", () => {
    const svg = buildAnnotationSvg(document, [{ id: "a", kind: "arrow", color: "black", x1: 0.2, y1: 0.2, x2: 0.2, y2: 0.2 }], W, H);
    expect(svg.querySelector("line")).toBeNull();
  });

  it("四角の塗り: 薄い塗りは不透明度つき・塗りつぶしは同色・既定は枠だけ。破線も出る", () => {
    const rect = (fill?: "tint" | "solid", dash?: "dashed"): ImageAnnotation => ({ id: "r", kind: "rect", color: "green", x: 0.1, y: 0.1, w: 0.3, h: 0.3, ...(fill ? { fill } : {}), ...(dash ? { dash } : {}) });
    const tint = buildAnnotationSvg(document, [rect("tint")], W, H).querySelector("rect")!;
    expect(tint.getAttribute("fill")).toBe(PALETTE.green.fill);
    expect(Number(tint.getAttribute("fill-opacity"))).toBe(TINT_OPACITY);
    const solid = buildAnnotationSvg(document, [rect("solid")], W, H).querySelector("rect")!;
    expect(solid.getAttribute("fill-opacity")).toBeNull();
    const plain = buildAnnotationSvg(document, [rect(undefined, "dashed")], W, H).querySelector("rect")!;
    expect(plain.getAttribute("fill")).toBe("none");
    expect(plain.getAttribute("stroke-dasharray")).toBeTruthy();
  });

  it("円は楕円の要素。中心と半径は比率から", () => {
    const e = buildAnnotationSvg(document, [{ id: "e", kind: "ellipse", color: "orange", x: 0.25, y: 0.25, w: 0.5, h: 0.5 }], W, H).querySelector("ellipse")!;
    expect(Number(e.getAttribute("cx"))).toBe(W / 2);
    expect(Number(e.getAttribute("cy"))).toBe(H / 2);
    expect(Number(e.getAttribute("rx"))).toBe(W * 0.25);
    expect(Number(e.getAttribute("ry"))).toBe(H * 0.25);
  });

  it("文字は textContent だけで入れる（マークアップは要素にならない）。改行は行ごとの tspan", () => {
    const evil = '<script>alert(1)</script><image href="https://example.com/x.png"/>';
    const a: TextAnnotation = { id: "t", kind: "text", color: "black", x: 0.1, y: 0.1, text: `${evil}\n二行目`, size: "m" };
    const svg = buildAnnotationSvg(document, [a], W, H);
    expect(svg.querySelector("script")).toBeNull();
    expect(svg.querySelector("image")).toBeNull();
    const spans = svg.querySelectorAll("tspan");
    expect(spans).toHaveLength(2);
    expect(spans[0].textContent).toBe(evil);
    expect(spans[1].textContent).toBe("二行目");
  });

  it("箱つきの文字: 箱の色の矩形が文字の下に敷かれ、白い箱に白い文字は黒になる", () => {
    const a: TextAnnotation = { id: "t", kind: "text", color: "white", x: 0.1, y: 0.1, text: "A", size: "m", box: "white" };
    const svg = buildAnnotationSvg(document, [a], W, H);
    const g = svg.querySelector("g")!;
    expect(g.firstElementChild!.tagName).toBe("rect");
    expect(g.firstElementChild!.getAttribute("fill")).toBe(PALETTE.white.fill);
    expect(svg.querySelector("text")!.getAttribute("fill")).toBe(PALETTE.black.fill);
  });

  it("書体を渡すと文字に付く（既定は継承）", () => {
    const a: TextAnnotation = { id: "t", kind: "text", color: "black", x: 0.1, y: 0.1, text: "A", size: "s" };
    expect(buildAnnotationSvg(document, [a], W, H).querySelector("text")!.getAttribute("font-family")).toBe("inherit");
    expect(buildAnnotationSvg(document, [a], W, H, { fontFamily: "serif" }).querySelector("text")!.getAttribute("font-family")).toBe("serif");
  });
});

describe("textBackdropRect（画面と共有する箱の計算）", () => {
  it("実測が無ければ概算（textBoxPx）に余白を足し、実測があればそれを使う", () => {
    const a: TextAnnotation = { id: "t", kind: "text", color: "black", x: 0.1, y: 0.2, text: "abc", size: "m", box: "black" };
    const est = textBoxPx(a, W, H);
    const r = textBackdropRect(a, W, H);
    expect(r.x).toBeLessThan(est.x);
    expect(r.w).toBeGreaterThan(est.w);
    const m = textBackdropRect(a, W, H, { x: 10, y: 10, w: 100, h: 20 });
    expect(m.x).toBeLessThan(10);
    expect(m.w).toBeGreaterThan(100);
  });
});
