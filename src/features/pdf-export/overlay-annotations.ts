// 印刷・PDF の複製に、画像の注釈を重ねる。
//
// 画面では注釈をエディタの外の層（ImageAnnotationBlockLayer）が重ねているので、本文の DOM だけを
// 複製する印刷には載らない。ここで、複製の中の画像ブロックの画像を包む要素に、同じ大きさで重なる
// SVG を入れる。SVG は画面と同じ計算（image-annotations/annotation-svg.ts）で作り、
// viewBox は「画面での画像の表示の幅 × 高さ」。印刷での画像の大きさが画面と違っても、比率で合う。
// 注釈は他人の共有ノートからも来るので、必ず sanitizeAnnotations を通す。

import { buildAnnotationSvg } from "../image-annotations/annotation-svg";
import { sanitizeAnnotations } from "../image-annotations/geometry";

const OUTER = '[data-node-type="blockOuter"]';
const CONTENT = '.bn-block-content[data-content-type="image"]';
const IMG = "img.bn-visual-media";
/** 画面の注釈の層（クローンに紛れ込んでも二重にならないよう落とす） */
const LAYER_ATTR = "data-image-annotation-layer";
/** 印刷用に重ねた SVG の目印 */
export const PRINT_ANNOTATION_ATTR = "data-print-image-annotation";

/** blockId → blockOuter。data-id の比較を属性セレクタに埋めない（id の文字に依らない） */
function indexOuters(root: ParentNode): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>();
  root.querySelectorAll<HTMLElement>(`${OUTER}[data-id]`).forEach((outer) => {
    const id = outer.getAttribute("data-id");
    if (id && !map.has(id)) map.set(id, outer);
  });
  return map;
}

/** 画像ブロック自身の img（子ブロックの画像は拾わない） */
function imageOf(outer: HTMLElement): HTMLImageElement | null {
  const content = outer.querySelector<HTMLElement>(CONTENT);
  if (!content || content.closest(OUTER) !== outer) return null;
  return content.querySelector<HTMLImageElement>(IMG);
}

/** 画面での画像の表示の大きさ（px）。取れなければ画像本来の大きさ。それも無ければ null */
function displaySize(shown: HTMLImageElement | null, copy: HTMLImageElement): { w: number; h: number } | null {
  const rect = shown?.getBoundingClientRect?.();
  if (rect && rect.width > 0 && rect.height > 0) return { w: rect.width, h: rect.height };
  for (const img of [shown, copy]) {
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) return { w: img.naturalWidth, h: img.naturalHeight };
  }
  return null;
}

/**
 * 複製（clone）の画像ブロックに、注釈の SVG を重ねる。重ねた枚数を返す。
 * original は画面のエディタ（画像の表示の大きさを測る）。annotations は blockId → 注釈（未消毒でよい）。
 */
export function overlayImageAnnotations(
  original: HTMLElement,
  clone: HTMLElement,
  annotations: Record<string, unknown> | undefined | null,
): number {
  clone.querySelectorAll(`[${LAYER_ATTR}]`).forEach((el) => el.remove());
  if (!annotations || typeof annotations !== "object") return 0;
  const shownOuters = indexOuters(original);
  const copyOuters = indexOuters(clone);
  let count = 0;
  for (const [blockId, raw] of Object.entries(annotations)) {
    if (blockId === "__proto__") continue;
    const items = sanitizeAnnotations(raw);
    if (items.length === 0) continue;
    const copyOuter = copyOuters.get(blockId);
    const copyImg = copyOuter ? imageOf(copyOuter) : null;
    if (!copyImg) continue;
    const shownOuter = shownOuters.get(blockId);
    const size = displaySize(shownOuter ? imageOf(shownOuter) : null, copyImg);
    const host = copyImg.parentElement;
    if (!size || !host) continue;
    const svg = buildAnnotationSvg(clone.ownerDocument, items, size.w, size.h);
    svg.setAttribute(PRINT_ANNOTATION_ATTR, "");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    // 印刷の CSS（svg { height: auto }）に負けないよう important で置く
    const style = svg.style;
    style.setProperty("position", "absolute", "important");
    style.setProperty("inset", "0", "important");
    style.setProperty("width", "100%", "important");
    style.setProperty("height", "100%", "important");
    style.setProperty("max-width", "none", "important");
    style.setProperty("pointer-events", "none", "important");
    host.style.position = "relative";
    host.appendChild(svg);
    count += 1;
  }
  return count;
}
