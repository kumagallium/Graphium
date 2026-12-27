// 添付・引用した Office の素材（Word / Excel / PowerPoint）の本文を、チャットに渡す文字にする。
//
// 検索の索引（lexical-search）と同じ抽出器を使うが、索引と違って「探せる行」に絞らず、
// 表の数値もそのまま渡す。図・画像は渡らない（文字だけ）。
// 種類は拡張子や MIME ではなく中身で見分ける（.doc の名前の .docx や、パスワード付きの .docx も正しく扱える）。

import { inspectOffice } from "../../lib/office-unzip";

/** これ以上の大きさのファイルは読まない（索引の PDF・Office の上限と同じ） */
export const OFFICE_CHAT_MAX_BYTES = 40 * 1024 * 1024;
/** .xlsx を展開した XML の合計の上限（索引と同じ。小さく見えて展開すると巨大なファイルで画面を止めない） */
const XLSX_MAX_XML_BYTES = 20 * 1024 * 1024;

export type OfficeTextFailure =
  /** 大きすぎる */
  | "too-large"
  /** パスワード付き */
  | "encrypted"
  /** 開けたが文字が無い（画像だけの文書など） */
  | "no-text"
  /** 壊れている・対応していない形式・取得できない */
  | "unreadable";

export type OfficeTextResult = { ok: true; text: string } | { ok: false; reason: OfficeTextFailure };

function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/** 展開せずに、入っているファイルの名前と XML の合計の大きさだけを見る */
function inspectZip(bytes: Uint8Array): { kind: "docx" | "xlsx" | "pptx" | null; xmlBytes: number } {
  let kind: "docx" | "xlsx" | "pptx" | null = null;
  let xmlBytes = 0;
  inspectOffice(bytes, (file) => {
    if (/\.(xml|rels)$/i.test(file.name)) xmlBytes += file.originalSize;
    if (file.name.startsWith("word/")) kind ??= "docx";
    else if (file.name.startsWith("xl/")) kind ??= "xlsx";
    else if (file.name.startsWith("ppt/")) kind ??= "pptx";
  });
  return { kind, xmlBytes };
}

async function readText(bytes: Uint8Array): Promise<OfficeTextResult> {
  let text = "";
  if (!isZip(bytes)) {
    const { extractLegacyOfficeText } = await import("../../lib/legacy-office/extract");
    text = extractLegacyOfficeText(bytes);
  } else {
    const { kind, xmlBytes } = inspectZip(bytes);
    if (kind === "docx") {
      const [mammoth, { extractDocxText }] = await Promise.all([import("mammoth"), import("../../lib/docx-text")]);
      // 渡された配列が大きなバッファの一部でも、その範囲だけを渡す
      const arrayBuffer = new Uint8Array(bytes).buffer;
      text = (await extractDocxText(mammoth, { arrayBuffer })).value;
    } else if (kind === "xlsx") {
      if (xmlBytes > XLSX_MAX_XML_BYTES) return { ok: false, reason: "too-large" };
      const { readXlsx } = await import("../office-import/xlsx");
      text = readXlsx(bytes)
        .sheets.filter((s) => s.csv.trim())
        .map((s) => `--- ${s.name} ---\n${s.csv}`)
        .join("\n");
    } else if (kind === "pptx") {
      const { readPptx } = await import("../office-import/pptx");
      text = (await readPptx(bytes)).slides
        .filter((s) => s.text.trim())
        .map((s) => `--- ${s.index} ---\n${s.text}`)
        .join("\n");
    } else {
      return { ok: false, reason: "unreadable" };
    }
  }
  return text.trim() ? { ok: true, text } : { ok: false, reason: "no-text" };
}

/** Office ファイルの本文を取り出す。読めないときは理由を返す（投げない） */
export async function extractOfficeMaterialText(blob: Blob): Promise<OfficeTextResult> {
  if (blob.size >= OFFICE_CHAT_MAX_BYTES) return { ok: false, reason: "too-large" };
  try {
    return await readText(new Uint8Array(await blob.arrayBuffer()));
  } catch (err) {
    const reason = (err as { reason?: unknown } | null)?.reason;
    // "too-large" は展開の上限（lib/office-unzip）で止めたもの
    if (reason === "encrypted" || reason === "too-large") return { ok: false, reason };
    return { ok: false, reason: "unreadable" };
  }
}
