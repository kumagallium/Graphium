// PDF からテキストを抽出するクライアント側ヘルパー
// react-pdf 同梱の pdfjs を流用する（追加依存なし）

import { pdfjs } from "react-pdf";
import { PDFJS_DOC_OPTIONS } from "../../lib/pdfjs-config";
import { MAX_OCR_PAGES, PDF_OCR_DEFAULT_LANGS, pickPdfOcrLangs, planPdfOcrPages } from "./pdf-ocr-plan";
import { planPageRegions } from "./pdf-ocr-layout";
import { pdfOpenErrorMessage } from "./pdf-open-error";
import { boundedPdfPageCount } from "../../lib/pdf-page-limit";

// 1 回の呼び出しで全文を渡す経路の上限と打ち切り注記は、Node（MCP）からも使えるよう
// source-ingest-input.ts に置いている（このファイルは react-pdf に依存するブラウザ専用）。
import { capForSingleCall, PDF_TRUNCATION_MARKER, SINGLE_CALL_MAX_CHARS } from "./source-ingest-input";
export { capForSingleCall, PDF_TRUNCATION_MARKER, SINGLE_CALL_MAX_CHARS };

export type ExtractedPdf = {
  title: string;
  text: string;
  pageCount: number;
  /** pageStarts[i] = 返す text 上で (i+1) ページ目のテキストが始まる文字オフセット。読んだページ数ぶん。
   *  出典照合（quote-match.ts の resolveQuoteLocation）がページ番号を解くのに使う。 */
  pageStarts?: number[];
  /** OCR（画像から文字を読む）で読めたページ数。読まなかったら undefined */
  ocrPages?: number;
};

export type ExtractPdfTextOptions = {
  /**
   * スキャン PDF（文字の層が無いページが半分以上）なら、そのページを端末内 OCR で読む。
   * 取り込みだけが渡す（検索の索引・出典照合などの読み直しでは重いので読まない —
   * 取り込みで読んだ文字は素材の索引の ocrText に残し、そちらを使う）。
   */
  ocr?: {
    /** done ページまで読んだ（total は読む予定のページ数） */
    onProgress?: (done: number, total: number) => void;
  };
  /** 綴じた PDF で、AI がもう読んだページ（1 始まり）。文字の層の代わりに使い、端末内 OCR では読まない */
  pageReadings?: ReadonlyMap<number, string>;
};

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
}

/**
 * PDF Blob からテキスト全体とメタタイトルを抽出する。
 * 打ち切りはしない（全ページを読んで全文を返す） — 窓分割で読む消費者が全文を必要とするため。
 * 1 回の呼び出しで全文を LLM に渡す経路は capForSingleCall で別途上限を掛けること。
 */
export async function extractPdfText(
  blob: Blob,
  signal?: AbortSignal,
  options: ExtractPdfTextOptions = {},
): Promise<ExtractedPdf> {
  throwIfAborted(signal);
  const buffer = await blob.arrayBuffer();
  throwIfAborted(signal);
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer), ...PDFJS_DOC_OPTIONS });
  const cancelLoading = () => { void loadingTask.destroy(); };
  signal?.addEventListener("abort", cancelLoading, { once: true });

  try {
    let doc: Awaited<typeof loadingTask.promise>;
    try {
      doc = await loadingTask.promise;
    } catch (err) {
      // パスワード付き・壊れた PDF は、pdf.js の英語の文言（"No password given" 等）が
      // そのまま画面に出ていた。原因が分かるものは短い説明に置き換える
      throwIfAborted(signal);
      const message = pdfOpenErrorMessage(err);
      throw message ? new Error(message) : err;
    }
    throwIfAborted(signal);
    // ページ数は PDF が自分で名乗る数。上限までを読む（名乗りだけ大きいファイルで終わらなくなるのを防ぐ）
    const pageCount = boundedPdfPageCount(doc.numPages);
    const parts: string[] = [];

    for (let i = 1; i <= pageCount; i++) {
      throwIfAborted(signal);
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      throwIfAborted(signal);
      const pageText = content.items
        .map((item) => ("str" in item ? (item as { str: string }).str : ""))
        .filter(Boolean)
        .join(" ");
      parts.push(pageText);
    }

    // スキャン PDF は、文字の層が無いページを OCR で読んで差し替える
    let ocrPages: number | undefined;
    // 「文字の層が無いページが半分以上か」は、AI の読みを入れる前の文字で決める
    const thin = options.ocr ? planPdfOcrPages(parts, Infinity) : [];
    options.pageReadings?.forEach((text, page) => { if (page <= parts.length) parts[page - 1] = text; });
    if (options.ocr) {
      const targets = thin.filter((i) => !options.pageReadings?.has(i + 1)).slice(0, MAX_OCR_PAGES);
      if (targets.length > 0) {
        ocrPages = await ocrPdfPages(doc, targets, parts, signal, options.ocr.onProgress);
      }
    }

    // parts.join("\n\n") 前の、各ページ開始オフセットを先に出しておく（join は
    // ページ間に "\n\n"（2 文字）を挟むだけなので、結合後のオフセットも機械的に求まる）。
    // 打ち切りをしなくなったので、全ページぶんがそのまま残る。
    const rawPageStarts: number[] = [];
    {
      let offset = 0;
      for (let i = 0; i < parts.length; i++) {
        rawPageStarts.push(offset);
        offset += parts[i].length + (i < parts.length - 1 ? 2 : 0);
      }
    }

    const joined = parts.join("\n\n");
    const text = joined.trim();
    // 先頭 trim で削れた文字数だけ、各ページ開始オフセットを引く。
    const leadingTrimmed = joined.length - joined.trimStart().length;
    const pageStarts = rawPageStarts.map((s) => Math.max(0, s - leadingTrimmed));

    let title = "";
    try {
      const meta = await doc.getMetadata();
      const info = meta?.info as { Title?: string } | undefined;
      title = info?.Title?.trim() ?? "";
    } catch {
      // メタなし PDF はタイトル空のまま
    }

    return { title, text, pageCount, pageStarts, ...(ocrPages ? { ocrPages } : {}) };
  } finally {
    signal?.removeEventListener("abort", cancelLoading);
    // 読み終えた文書を pdf.js に返す。返さないと、取り込みや語彙索引で何百件も読む間、
    // 文書ごとの内部データが残り続ける（停止したときは cancelLoading がもう破棄している）
    if (!signal?.aborted) void loadingTask.destroy();
  }
}

/** OCR に渡すページ画像の倍率（72dpi 基準。2 倍で約 144dpi — 論文の本文の字が読める大きさ） */
const OCR_RENDER_SCALE = 2;
/** 描画する画像の長辺の上限（大判のスキャンで巨大なキャンバスを作らない） */
const OCR_MAX_RENDER_EDGE = 2400;

/** 画素を墨とみなす明るさの上限（0〜255）。スキャンは白黒のことが多いので中間で切る */
const INK_LUMINANCE = 128;

/** 描いたページを、読む順の領域ごとの PNG にする（2 段組みでなければページ全体の 1 枚） */
async function cropReadingRegions(canvas: HTMLCanvasElement): Promise<Blob[]> {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const toBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/png"));
  if (!ctx) {
    const whole = await toBlob(canvas);
    return whole ? [whole] : [];
  }
  const { width, height } = canvas;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++) {
    const o = i * 4;
    // 透明の画素（描かれていない所）は白とみなす
    const lum = pixels[o + 3] === 0 ? 255 : (pixels[o] * 299 + pixels[o + 1] * 587 + pixels[o + 2] * 114) / 1000;
    ink[i] = lum < INK_LUMINANCE ? 1 : 0;
  }
  const regions = planPageRegions(ink, width, height);
  if (regions.length === 1 && regions[0].width === width && regions[0].height === height) {
    const whole = await toBlob(canvas);
    return whole ? [whole] : [];
  }
  const blobs: Blob[] = [];
  for (const r of regions) {
    const part = document.createElement("canvas");
    part.width = r.width;
    part.height = r.height;
    const pctx = part.getContext("2d");
    if (!pctx) continue;
    // 透明の背景は白で塗っておく（OCR が黒い背景と取り違えないように）
    pctx.fillStyle = "#fff";
    pctx.fillRect(0, 0, r.width, r.height);
    pctx.drawImage(canvas, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
    const blob = await toBlob(part);
    part.width = 0;
    part.height = 0;
    if (blob) blobs.push(blob);
  }
  return blobs;
}

/**
 * 指定ページを画像に描いて端末内 OCR で読み、parts の該当ページを読んだ文字に差し替える。
 * 1 ページ読めなくても（OCR の失敗・時間切れ）、ほかのページは続ける。読めたページ数を返す。
 */
async function ocrPdfPages(
  doc: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>,
  targets: number[],
  parts: string[],
  signal: AbortSignal | undefined,
  onProgress: ((done: number, total: number) => void) | undefined,
): Promise<number> {
  const { recognizeImage } = await import("../../lib/ocr");
  let read = 0;
  // 読む言語。最初に文字が読めたページで決める（pickPdfOcrLangs）
  let langs: string | undefined;
  onProgress?.(0, targets.length);
  for (let k = 0; k < targets.length; k++) {
    throwIfAborted(signal);
    const index = targets[k];
    try {
      const page = await doc.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(OCR_RENDER_SCALE, OCR_MAX_RENDER_EDGE / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      // 2 段組みは段ごとに切り分けて読む（エンジンはページ全体を上から 1 行ずつ並べるので、
      // そのままだと左右の段の行がつながる。pdf-ocr-layout.ts）
      const images = await cropReadingRegions(canvas);
      // キャンバスの画素を早めに手放す（数十ページ続けて読むので）
      canvas.width = 0;
      canvas.height = 0;
      let usedTesseract = false;
      const readImages = async (pageLangs: string) => {
        const texts: string[] = [];
        for (const image of images) {
          throwIfAborted(signal);
          const { text, engine } = await recognizeImage(image, { langs: pageLangs });
          if (engine === "tesseract") usedTesseract = true;
          if (text.trim()) texts.push(text.trim());
        }
        return texts;
      };
      let texts = await readImages(langs ?? PDF_OCR_DEFAULT_LANGS);
      if (langs === undefined && texts.length > 0) {
        // 最初に文字が読めたページで言語を決める。英語の論文なら英語だけで読み直す
        // （日本語＋英語では、斜体や式の所に日本語の字が混ざる）。言語の指定が効くのは
        // Tesseract だけなので、端末内 OCR（PP-OCR）で読んだときは読み直さない
        langs = pickPdfOcrLangs(texts.join("\n"));
        if (langs !== PDF_OCR_DEFAULT_LANGS && usedTesseract) texts = await readImages(langs);
      }
      if (texts.length > 0) {
        parts[index] = texts.join("\n");
        read++;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      console.warn(`[pdf] ${index + 1} ページ目を OCR で読めませんでした`, err);
    }
    onProgress?.(k + 1, targets.length);
  }
  return read;
}

// 翻訳取り込み用の上限。要約と違い「全文」を訳すため Summary より広く取る。
// それでも巨大な PDF はコスト・レイテンシが膨らむので上限で打ち切る。
const MAX_TRANSLATE_CHARS = 200_000;

export type ExtractedPdfPages = {
  title: string;
  /** ページごとの抽出テキスト（チャンク分割の境界に使う） */
  pages: string[];
  pageCount: number;
  /** 上限で途中打ち切りした場合 true */
  truncated: boolean;
};

/**
 * PDF Blob を「ページ単位のテキスト配列」として抽出する。
 * 翻訳取り込みでチャンク分割するために使う（ページ境界を自然な区切りにする）。
 * extractPdfText とは別関数にして既存経路を壊さない。
 */
export async function extractPdfPages(blob: Blob): Promise<ExtractedPdfPages> {
  const buffer = await blob.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer), ...PDFJS_DOC_OPTIONS });
  try {
    let doc: Awaited<typeof loadingTask.promise>;
    try {
      doc = await loadingTask.promise;
    } catch (err) {
      // パスワード付き・壊れた PDF は短い説明にする（extractPdfText と同じ）
      const message = pdfOpenErrorMessage(err);
      throw message ? new Error(message) : err;
    }
    return await readPdfPages(doc);
  } finally {
    // 読み終えた文書を pdf.js に返す（extractPdfText と同じ）
    void loadingTask.destroy();
  }
}

async function readPdfPages(doc: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>): Promise<ExtractedPdfPages> {
  const pageCount = boundedPdfPageCount(doc.numPages);
  const pages: string[] = [];
  let total = 0;
  let pagesRead = 0;

  for (let i = 1; i <= pageCount; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? (item as { str: string }).str : ""))
      .filter(Boolean)
      .join(" ")
      .trim();
    pages.push(pageText);
    total += pageText.length;
    pagesRead = i;
    if (total > MAX_TRANSLATE_CHARS) break;
  }

  const truncated = pagesRead < pageCount;

  let title = "";
  try {
    const meta = await doc.getMetadata();
    const info = meta?.info as { Title?: string } | undefined;
    title = info?.Title?.trim() ?? "";
  } catch {
    // メタなし PDF はタイトル空のまま
  }

  return { title, pages, pageCount, truncated };
}
