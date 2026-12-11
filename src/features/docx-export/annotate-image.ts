// 画像の注釈を、Word に貼る画像に焼き込む補助。
//
// 注釈のある画像は、元の画像と注釈を canvas に合成した PNG にして書き出す。
// 注釈の SVG は画面・印刷と同じ計算（image-annotations/annotation-svg.ts）で DOM から組み、
// 文字列の連結はしない（注釈の文字は他人の共有ノートからも来る）。
// DOM と canvas を使うので、純ロジックのファイル（blocks-to-docx）からは import しない。
// 失敗はすべて null で返し、書き出し側が注釈なしの元の画像に戻す。
import { buildAnnotationSvg } from "../image-annotations/annotation-svg";
import { sanitizeAnnotations } from "../image-annotations/geometry";
import type { ImageAnnotation } from "../image-annotations/types";
import type { DocxImage } from "./blocks-to-docx";

/** 合成する canvas の長辺の上限（巨大な写真を PNG にして Word を重くしない。Word の本文幅には十分） */
export const MAX_COMPOSITE_SIDE = 2400;
/** canvas の面積の上限 */
export const MAX_COMPOSITE_PIXELS = 16_000_000;

/** 元画像の長辺の上限（これを超える寸法を名乗る画像は、デコードせず合成しない） */
export const MAX_SOURCE_SIDE = 20_000;
/** 元画像の画素数の上限 */
export const MAX_SOURCE_PIXELS = 100_000_000;

/**
 * 元画像をデコードしてよい寸法か（純関数）。ヘッダの寸法で、デコードの前に見る。
 * 寸法が不明（0・非数）なら false。DocxImage の寸法は読み込み側（readImageInfo やデコード済みの値）が
 * 持つもので、不明なものはそもそも DocxImage にならない。ここでは念のため不明も弾き、元の画像のまま書き出す。
 */
export function isSafeToDecode(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return false;
  return Math.max(width, height) <= MAX_SOURCE_SIDE && width * height <= MAX_SOURCE_PIXELS;
}

/** 注釈の文字の書体（SVG を画像にすると継承が効かないので、日本語の読める書体を並べる） */
export const ANNOTATION_FONT_FAMILY =
  '"Hiragino Sans", "Yu Gothic", "Meiryo", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';

/** 合成後の大きさを決める（純関数）。長辺が上限を超えるときは縦横比を保って縮める。作れない大きさは null */
export function planCompositeSize(width: number, height: number): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  const scale = Math.min(1, MAX_COMPOSITE_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  if (w * h > MAX_COMPOSITE_PIXELS) return null;
  return { width: w, height: h };
}

/** blockId の注釈を消毒して取り出す（無い・空は空配列）。ページの値は他人のものでもありうる */
export function annotationsForBlock(
  annotations: Record<string, unknown> | undefined | null,
  blockId: string,
): ImageAnnotation[] {
  if (!annotations || typeof annotations !== "object" || !blockId || blockId === "__proto__") return [];
  if (!Object.prototype.hasOwnProperty.call(annotations, blockId)) return [];
  return sanitizeAnnotations(annotations[blockId]);
}

/** 注釈の SVG を、画像にできる文字列（XML）にする。viewBox は合成する canvas の大きさ */
export function annotationSvgText(items: readonly ImageAnnotation[], width: number, height: number): string {
  const svg = buildAnnotationSvg(document, items, width, height, { fontFamily: ANNOTATION_FONT_FAMILY });
  return new XMLSerializer().serializeToString(svg);
}

/** 画像の読み込みを待つ上限（読み込みも失敗も来ない環境で、Word の書き出しを止めない） */
export const IMAGE_LOAD_TIMEOUT_MS = 10_000;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    const timer = setTimeout(() => reject(new Error("image load timeout")), IMAGE_LOAD_TIMEOUT_MS);
    el.onload = () => {
      clearTimeout(timer);
      resolve(el);
    };
    el.onerror = () => {
      clearTimeout(timer);
      reject(new Error("image decode failed"));
    };
    el.src = url;
  });
}

const MIME: Record<DocxImage["type"], string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
};

/**
 * 画像に注釈を焼き込んだ PNG を作る。元の画像を canvas に描き、注釈の SVG を画像にして重ねる。
 * 描けない環境・失敗・大きすぎる画像は null（呼び出し側が元の画像を使う）。
 */
export async function composeAnnotatedImage(
  base: DocxImage,
  items: readonly ImageAnnotation[],
): Promise<DocxImage | null> {
  if (items.length === 0) return null;
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Image === "undefined") return null;
  // 出力側だけでなく、元画像の寸法もデコードの前に見る（巨大な寸法を名乗る画像で固まらないように）
  if (!isSafeToDecode(base.width, base.height)) return null;
  const size = planCompositeSize(base.width, base.height);
  if (!size) return null;
  const urls: string[] = [];
  try {
    const baseUrl = URL.createObjectURL(new Blob([base.data as BlobPart], { type: MIME[base.type] }));
    urls.push(baseUrl);
    const svgUrl = URL.createObjectURL(
      new Blob([annotationSvgText(items, size.width, size.height)], { type: "image/svg+xml;charset=utf-8" }),
    );
    urls.push(svgUrl);
    const [photo, overlay] = await Promise.all([loadImage(baseUrl), loadImage(svgUrl)]);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    // 透明な画像が Word で黒く見えないよう白で塗る
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(photo, 0, 0, size.width, size.height);
    ctx.drawImage(overlay, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return null;
    const data = new Uint8Array(await blob.arrayBuffer());
    return { data, type: "png", width: size.width, height: size.height };
  } catch {
    return null;
  } finally {
    for (const u of urls) URL.revokeObjectURL(u);
  }
}
