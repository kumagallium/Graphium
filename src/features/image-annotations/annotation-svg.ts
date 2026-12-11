// 画像の注釈 1 枚分（items・幅・高さ）から SVG 要素を作る（印刷・PDF・Word の書き出し用）。
//
// 画面の ImageAnnotationLayer（React）と同じ式・色・矢印の形（geometry.ts）を使うので、
// 書き出しても画面と同じ見た目になる。注釈の文字は他人の共有ノートからも来るため、
// HTML / SVG の文字列は連結せず、DOM（createElementNS と textContent）だけで組む。
// 取得先になる要素（image・foreignObject・use など）は作らない。

import {
  PALETTE,
  TEXT_BOX_PAD_X,
  TEXT_BOX_PAD_Y,
  TINT_OPACITY,
  arrowParts,
  dashArray,
  scalebarLayout,
  strokePx,
  textBoxPx,
  textColorOnBox,
  textFontPx,
} from "./geometry";
import type { ImageAnnotation, ScalebarAnnotation, TextAnnotation } from "./types";

export const SVG_NS = "http://www.w3.org/2000/svg";

export type Rect = { x: number; y: number; w: number; h: number };

/** 文字の背景の箱の矩形（px）。文字の実寸（measured。無ければ概算）に余白を足す。画面と書き出しで共有 */
export function textBackdropRect(a: TextAnnotation, w: number, h: number, measured?: Rect | null): Rect {
  const fs = textFontPx(a.size, w);
  const b = measured ?? textBoxPx(a, w, h);
  const px = fs * TEXT_BOX_PAD_X;
  const py = fs * TEXT_BOX_PAD_Y;
  return { x: b.x - px, y: b.y - py, w: b.w + px * 2, h: b.h + py * 2 };
}

export type AnnotationSvgOptions = {
  /** 文字の書体。画面（HTML の中）は継承（"inherit"）でよいが、画像にするときは具体名を渡す */
  fontFamily?: string;
};

function el<K extends string>(doc: Document, tag: K, attrs: Record<string, string | number | undefined>): SVGElement {
  const node = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) node.setAttribute(k, String(v));
  }
  return node;
}

function textNode(doc: Document, a: TextAnnotation, w: number, h: number, fontFamily: string): SVGElement {
  const g = el(doc, "g", {});
  const fs = textFontPx(a.size, w);
  if (a.box) {
    const r = textBackdropRect(a, w, h);
    g.appendChild(el(doc, "rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill: PALETTE[a.box].fill }));
  }
  const text = el(doc, "text", {
    x: a.x * w,
    y: a.y * h,
    "font-size": fs,
    "font-weight": 500,
    fill: PALETTE[textColorOnBox(a.color, a.box)].fill,
    "dominant-baseline": "text-before-edge",
    "font-family": fontFamily,
  });
  a.text.split("\n").forEach((line, i) => {
    const tspan = el(doc, "tspan", { x: a.x * w, dy: i === 0 ? 0 : fs * 1.25 });
    // 文字は textContent だけで入れる（マークアップとして解釈させない）
    tspan.textContent = line === "" ? "​" : line;
    text.appendChild(tspan);
  });
  g.appendChild(text);
  return g;
}

/** スケールバー: 塗りつぶした細い棒と、その上に中央揃えの文字（「500 nm」）。形は geometry.ts の scalebarLayout が正 */
function scalebarNode(doc: Document, a: ScalebarAnnotation, w: number, h: number, fontFamily: string): SVGElement | null {
  const L = scalebarLayout(a, w, h);
  if (L.bar.w <= 0) return null;
  const g = el(doc, "g", {});
  if (a.box) {
    const r = L.backdrop;
    g.appendChild(el(doc, "rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill: PALETTE[a.box].fill }));
  }
  g.appendChild(el(doc, "rect", { x: L.bar.x, y: L.bar.y, width: L.bar.w, height: L.bar.h, fill: PALETTE[a.color].fill }));
  const text = el(doc, "text", {
    x: L.label.cx,
    y: L.label.y,
    "font-size": L.label.fs,
    "font-weight": 500,
    fill: PALETTE[textColorOnBox(a.color, a.box)].fill,
    "text-anchor": "middle",
    "dominant-baseline": "text-before-edge",
    "font-family": fontFamily,
  });
  // 文字は textContent だけで入れる（マークアップとして解釈させない）
  text.textContent = L.label.text;
  g.appendChild(text);
  return g;
}

function shapeNode(doc: Document, a: ImageAnnotation, w: number, h: number, fontFamily: string): SVGElement | null {
  if (a.kind === "text") return textNode(doc, a, w, h, fontFamily);
  if (a.kind === "scalebar") return scalebarNode(doc, a, w, h, fontFamily);
  const { fill } = PALETTE[a.color];
  const sw = strokePx(w, a.weight);
  const dashes = dashArray(a.dash, sw);
  if (a.kind === "arrow") {
    const parts = arrowParts(a.x1 * w, a.y1 * h, a.x2 * w, a.y2 * h, sw, a.head);
    if (!parts) return null;
    const pts = (ps: Array<[number, number]>) => ps.map(([px, py]) => `${px},${py}`).join(" ");
    const g = el(doc, "g", { "stroke-linecap": "butt", "stroke-linejoin": "miter" });
    g.appendChild(
      el(doc, "line", {
        x1: parts.line.x1,
        y1: parts.line.y1,
        x2: parts.line.x2,
        y2: parts.line.y2,
        stroke: fill,
        "stroke-width": sw,
        "stroke-dasharray": dashes,
      }),
    );
    if (parts.endHead) g.appendChild(el(doc, "polygon", { points: pts(parts.endHead), fill }));
    if (parts.startHead) g.appendChild(el(doc, "polygon", { points: pts(parts.startHead), fill }));
    return g;
  }
  const x = a.x * w;
  const y = a.y * h;
  const rw = a.w * w;
  const rh = a.h * h;
  // 塗りは枠と同じ色。薄い塗りは下の画像が透けるので、データを隠さない
  const paint =
    a.fill === "tint"
      ? { fill, "fill-opacity": TINT_OPACITY }
      : a.fill === "solid"
        ? { fill }
        : { fill: "none" };
  const common = { ...paint, stroke: fill, "stroke-width": sw, "stroke-dasharray": dashes };
  const g = el(doc, "g", {});
  g.appendChild(
    a.kind === "rect"
      ? el(doc, "rect", { x, y, width: rw, height: rh, ...common })
      : el(doc, "ellipse", { cx: x + rw / 2, cy: y + rh / 2, rx: rw / 2, ry: rh / 2, ...common }),
  );
  return g;
}

/**
 * 注釈の SVG を作る。viewBox は「画像の表示の幅 × 高さ（px）」。線や文字の大きさは幅に比例するので、
 * 実際の描画の大きさが違っても（印刷・画像化）、比率のまま画面と同じ見た目になる。
 * items は呼び出し側で sanitizeAnnotations を通したもの。
 */
export function buildAnnotationSvg(
  doc: Document,
  items: readonly ImageAnnotation[],
  width: number,
  height: number,
  options: AnnotationSvgOptions = {},
): SVGSVGElement {
  const svg = el(doc, "svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
  }) as SVGSVGElement;
  const fontFamily = options.fontFamily ?? "inherit";
  for (const a of items) {
    const node = shapeNode(doc, a, width, height, fontFamily);
    if (node) svg.appendChild(node);
  }
  return svg;
}
