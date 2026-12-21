// 旧形式の Office ファイル（.doc / .xls / .ppt）の本文を文字列にする
//
// 全文の索引（use-lexical-sync.ts）と MCP の get_source_text（source-text.ts）が使う。
// ブラウザと Node の両方で動くよう、DOM にも Node の API にも依存しない。
//
// 既存のライブラリを使わず自前で読むのは、3 形式とも読めて、ブラウザと Node の両方で動き、
// 保守されているものが無いため（docs/ARCHITECTURE.md の §7 に比較を書いた）。

import { isCompoundFile, readCompoundFile, CfbError } from "./cfb";
import { readDisguisedText } from "./disguised";
import { readDocText } from "./doc";
import { LegacyOfficeError } from "./error";
import { readPptText } from "./ppt";
import { readXlsText } from "./xls";

export { LegacyOfficeError, type LegacyOfficeFailure } from "./error";

/** 1 ファイルから取り出す文字数の上限 */
export const LEGACY_OFFICE_MAX_CHARS = 2_000_000;

export type LegacyOfficeTextOptions = {
  /** 検索の索引に使う。Excel の、文字のセルが 1 つも無い行（測定値だけの行）を省く */
  forSearch?: boolean;
};

/**
 * 本文を取り出す。拡張子ではなく中身で見分ける（.doc の名前の Excel もそのまま読める）。
 * 読めないときは LegacyOfficeError を投げる（reason で理由が分かる）
 */
export function extractLegacyOfficeText(bytes: Uint8Array, options: LegacyOfficeTextOptions = {}): string {
  const maxChars = LEGACY_OFFICE_MAX_CHARS;
  if (!isCompoundFile(bytes)) {
    const text = readDisguisedText(bytes);
    if (text === null) throw new LegacyOfficeError("not-legacy-office");
    const kept = options.forSearch ? text.split("\n").filter(hasWords).join("\n") : text;
    return kept.slice(0, maxChars);
  }
  try {
    const file = readCompoundFile(bytes);
    // パスワード付きの .docx / .xlsx / .pptx も、同じ入れ物に包まれている
    if (file.stream("EncryptedPackage")) throw new LegacyOfficeError("encrypted");
    if (file.stream("Workbook") ?? file.stream("Book")) return readXlsText(file, { maxChars, textRowsOnly: options.forSearch });
    if (file.stream("WordDocument")) return readDocText(file, maxChars);
    if (file.stream("PowerPoint Document")) return readPptText(file, maxChars);
  } catch (err) {
    // 範囲の外を読もうとした = 壊れている
    if (err instanceof CfbError || err instanceof RangeError) throw new LegacyOfficeError("corrupt");
    throw err;
  }
  throw new LegacyOfficeError("not-legacy-office");
}

/** 数値と記号だけの行ではないか（指数表記の 1.0E-5 は数値とみなす） */
function hasWords(line: string): boolean {
  return /\p{L}/u.test(line.replace(/\d[eE][+-]?\d/g, ""));
}
