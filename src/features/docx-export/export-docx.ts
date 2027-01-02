// ノートを Word（.docx）で書き出す入口
//
// 画像の読み込みの既定実装・Document の組み立て・Packer・保存をここに持つ。
// ブロックの落とし込みは normalize-blocks.ts、Word の要素への変換は blocks-to-docx.ts。
// 画像は 1 枚読めなくても全体は失敗にせず、その箇所だけ差し込み文字になる。
// 外部の URL（http / https）は取りに行かない（既定で外部へ通信しないアプリの決まり）。

import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import type { TableMeta } from "../../lib/document-types";
import { downloadBlob } from "../../lib/download-file";
import { getActiveProvider } from "../../lib/storage/registry";
import { sniffMimeType } from "../sharing/materialize-blobs";
import { buildTableNames } from "../markdown-export/blocks-to-markdown";
import { sanitizeFilename } from "../markdown-export/filenames";
import {
  cleanXmlText,
  renderBlocksToDocx,
  textRuns,
  type DocxImage,
} from "./blocks-to-docx";
import { annotationsForBlock, composeAnnotatedImage, isSafeToDecode } from "./annotate-image";
import { readImageInfo } from "./image-info";
import { normalizeBlocksForDocx } from "./normalize-blocks";

export type { DocxImage };

export type DocxExportOptions = {
  title: string;
  /** 題の下に出すノートの日付の 1 行（source-date/note-date-line）。空なら出さない */
  dateLine?: string;
  blocks: unknown;
  tableMeta?: Record<string, TableMeta>;
  /** 計算が表へ書き戻す宣言。データ表に計算で足した列を表に入れるために要る */
  calcWritebacks?: Record<string, unknown[]>;
  /** チャートなど、画面の描画を画像にして返す。null ならフォールバック（表と説明文）を出す */
  captureBlockImage?: (blockId: string) => Promise<DocxImage | null>;
  loadMedia?: (url: string) => Promise<DocxImage | null>;
  loadInlineImage?: (fileId: string) => Promise<DocxImage | null>;
  /** 画像の注釈（blockId → 注釈。未消毒でよい）。あるブロックの画像は、注釈を焼き込んだ PNG で書き出す */
  imageAnnotations?: Record<string, unknown>;
  /** 注釈を焼き込む処理の差し替え（テスト用）。既定は canvas で合成する */
  composeAnnotatedImage?: typeof composeAnnotatedImage;
};

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
/** canvas に直すときの一辺・面積の上限（巨大な SVG で大きな canvas を確保しない） */
export const MAX_CANVAS_SIDE = 8192;
export const MAX_CANVAS_PIXELS = 40_000_000;

// ─────────────────────────────────────────────
// 画像の既定の読み込み
// ─────────────────────────────────────────────

/** WebP・SVG など Word が直接読めない画像を、document があるときだけ canvas で PNG にする */
async function rasterizeToPng(bytes: Uint8Array, mime: string): Promise<DocxImage | null> {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Image === "undefined") return null;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image decode failed"));
      el.src = url;
    });
    const width = img.naturalWidth || 600;
    const height = img.naturalHeight || 400;
    if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE || width * height > MAX_CANVAS_PIXELS) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) return null;
    g.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return null;
    const data = new Uint8Array(await blob.arrayBuffer());
    const info = readImageInfo(data);
    return info ? { data, type: info.type, width: info.width, height: info.height } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 向き（EXIF）つきの JPEG を、画面と同じ向きの画素に焼き直す。Word は向きの指定を見ないので、
 * そのまま埋め込むと縦横が逆の枠になる。焼けないときは、枠の縦横だけを向きに合わせる
 */
async function bakeOrientation(bytes: Uint8Array, width: number, height: number, orientation: number): Promise<DocxImage> {
  // 5〜8 は 90 度回る
  const size = orientation >= 5 ? { width: height, height: width } : { width, height };
  const fallback: DocxImage = { data: bytes, type: "jpg", ...size };
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Image === "undefined") return fallback;
  if (!isSafeToDecode(width, height)) return fallback;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image decode failed"));
      el.src = url;
    });
    // 描く側が向きを反映しない環境では、寸法が入れ替わらない
    if (img.naturalWidth !== size.width || img.naturalHeight !== size.height) return fallback;
    // 大きすぎる写真は、canvas の上限に収まるまで縮める
    const scale = Math.min(
      1,
      MAX_CANVAS_SIDE / Math.max(width, height),
      Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(size.width * scale));
    canvas.height = Math.max(1, Math.floor(size.height * scale));
    const g = canvas.getContext("2d");
    if (!g) return fallback;
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return fallback;
    return { data: new Uint8Array(await blob.arrayBuffer()), type: "jpg", width: canvas.width, height: canvas.height };
  } catch {
    return fallback;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** バイト列 → DocxImage。PNG / JPEG / GIF / BMP は縦横を読み、それ以外は PNG に直す。失敗は null */
export async function bytesToDocxImage(bytes: Uint8Array | undefined | null): Promise<DocxImage | null> {
  try {
    if (!bytes || bytes.length === 0) return null;
    const info = readImageInfo(bytes);
    if (info?.orientation) return await bakeOrientation(bytes, info.width, info.height, info.orientation);
    if (info) return { data: bytes, ...info };
    let mime = sniffMimeType(bytes);
    if (mime === "application/octet-stream") {
      const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
      if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) mime = "image/svg+xml";
    }
    if (!mime.startsWith("image/")) return null;
    return await rasterizeToPng(bytes, mime);
  } catch {
    return null;
  }
}

function decodeDataUrl(url: string): Uint8Array | null {
  const m = /^data:image\/[^;,]+((?:;[^;,]+)*?),(.*)$/s.exec(url);
  if (!m) return null;
  try {
    if (/;base64/i.test(m[1])) {
      const bin = atob(m[2].replace(/\s/g, ""));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new TextEncoder().encode(decodeURIComponent(m[2]));
  } catch {
    return null;
  }
}

async function readByFileId(fileId: string): Promise<DocxImage | null> {
  try {
    const bytes = await getActiveProvider().readMediaBytes?.(fileId, MAX_MEDIA_BYTES);
    return await bytesToDocxImage(bytes);
  } catch {
    return null;
  }
}

/** 既定の loadMedia。素材ライブラリの参照と data: だけ読む（外部 URL は取りに行かない） */
export async function defaultLoadMedia(url: string): Promise<DocxImage | null> {
  try {
    if (typeof url !== "string" || !url) return null;
    if (url.startsWith("data:image/")) {
      // data: は読み込み前の長さで切る（base64 は元の約 4/3 倍）
      if (url.length > MAX_MEDIA_BYTES * 1.4) return null;
      return await bytesToDocxImage(decodeDataUrl(url));
    }
    const fileId = getActiveProvider().extractFileId(url);
    return fileId ? await readByFileId(fileId) : null;
  } catch {
    return null;
  }
}

/** 既定の loadInlineImage */
export async function defaultLoadInlineImage(fileId: string): Promise<DocxImage | null> {
  return readByFileId(fileId);
}

// ─────────────────────────────────────────────
// 組み立て・保存
// ─────────────────────────────────────────────

/**
 * 本文の書体。英数字と日本語に同じ書体を当てる（別々にすると、英数字だけ太く・濃く見える）。
 * Windows と macOS の Office の両方に入っている名前を使う
 */
const FONT_BODY = { ascii: "Yu Gothic", hAnsi: "Yu Gothic", eastAsia: "Yu Gothic", cs: "Arial" };
const COLOR_BODY = "1F1F1F";

/** 見出しの体裁（大きさは半ポイント、間隔は twips）。色は本文と同じ、太字、次の段落と離れない */
function headingStyle(size: number, spacing: { before: number; after: number }) {
  return {
    run: { font: FONT_BODY, size, bold: true, color: COLOR_BODY },
    paragraph: { spacing, keepNext: true },
  };
}

/** ノートを .docx の Blob にする */
export async function buildNoteDocxBlob(options: DocxExportOptions): Promise<Blob> {
  const { title, blocks, tableMeta } = options;
  const normalized = normalizeBlocksForDocx(blocks, buildTableNames(blocks, tableMeta), options.calcWritebacks);
  const { children, numbering } = await renderBlocksToDocx(normalized, {
    captureBlockImage: options.captureBlockImage,
    loadMedia: options.loadMedia ?? defaultLoadMedia,
    loadInlineImage: options.loadInlineImage ?? defaultLoadInlineImage,
    annotateImage: options.imageAnnotations
      ? async (blockId, img) => {
          const items = annotationsForBlock(options.imageAnnotations, blockId);
          return items.length > 0 ? (options.composeAnnotatedImage ?? composeAnnotatedImage)(img, items) : null;
        }
      : undefined,
  });

  const cleanTitle = cleanXmlText(title ?? "").replace(/\s+/g, " ").trim();
  const titleParagraph = cleanTitle
    ? [
        new Paragraph({
          heading: HeadingLevel.TITLE,
          alignment: AlignmentType.LEFT,
          children: textRuns(cleanTitle),
        }),
      ]
    : [];

  const cleanDateLine = cleanXmlText(options.dateLine ?? "").trim();
  if (cleanDateLine) {
    titleParagraph.push(
      new Paragraph({ children: [new TextRun({ text: cleanDateLine, size: 18, color: "808080" })] }),
    );
  }

  const doc = new Document({
    title: cleanTitle,
    creator: "Graphium",
    styles: {
      default: {
        document: {
          run: { font: FONT_BODY, size: 21, color: COLOR_BODY },
          // 段落の後ろを少し空ける（間隔ゼロだと、段落・見出し・表が詰まって見える）
          paragraph: { spacing: { after: 120 } },
        },
        // 見出しの体裁をここで決める。決めないと Word の既定（細い水色の書体）になり、
        // 段の差も本文との差も分かりにくい
        title: headingStyle(40, { before: 0, after: 280 }),
        heading1: headingStyle(30, { before: 400, after: 140 }),
        heading2: headingStyle(26, { before: 320, after: 120 }),
        heading3: headingStyle(23, { before: 260, after: 100 }),
        heading4: headingStyle(21, { before: 220, after: 80 }),
        heading5: headingStyle(21, { before: 200, after: 80 }),
        heading6: headingStyle(21, { before: 200, after: 80 }),
      },
    },
    numbering: { config: numbering },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 },
          },
        },
        children: [...titleParagraph, ...children, ...(children.length === 0 && titleParagraph.length === 0 ? [new Paragraph({ children: [] })] : [])],
      },
    ],
  });
  return Packer.toBlob(doc);
}

/** ノートを Word ファイルとして保存する。保存を実行したら true、キャンセルなら false */
export async function exportNoteToDocx(options: DocxExportOptions): Promise<boolean> {
  const blob = await buildNoteDocxBlob(options);
  // 保存先は Word の書き出しだけで覚える（所定のフォルダに毎回保存する使い方のため）
  return downloadBlob(blob, `${sanitizeFilename(options.title)}.docx`, { rememberKey: "word" });
}
