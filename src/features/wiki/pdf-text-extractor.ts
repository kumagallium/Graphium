// PDF からテキストを抽出するクライアント側ヘルパー
// react-pdf 同梱の pdfjs を流用する（追加依存なし）

import { pdfjs } from "react-pdf";
import { PDFJS_DOC_OPTIONS } from "../../lib/pdfjs-config";
import { planPdfOcrPages } from "./pdf-ocr-plan";
import { pdfOpenErrorMessage } from "./pdf-open-error";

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
    const pageCount = doc.numPages;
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
    if (options.ocr) {
      const targets = planPdfOcrPages(parts);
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
      const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      // キャンバスの画素を早めに手放す（数十ページ続けて読むので）
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
      throwIfAborted(signal);
      if (image) {
        const { text } = await recognizeImage(image);
        const trimmed = text.trim();
        if (trimmed) {
          parts[index] = trimmed;
          read++;
        }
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
  const pageCount = doc.numPages;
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
