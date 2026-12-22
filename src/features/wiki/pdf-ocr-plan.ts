// スキャン PDF（ページが画像だけで、文字の層が無い PDF）を、端末内 OCR で読むかどうかの判定（純関数）。
//
// 古い論文の PDF は、紙をスキャンしただけで文字の層を持たないことが多い。pdf.js で文字を取ると
// 空になり、取り込みが「PDF から文字を読み取れませんでした」で止まっていた。
// 文字の層が薄いページが文書の半分以上なら「スキャン PDF」とみなし、薄いページだけを OCR で読む。
// ふつうの論文の図だけのページ（文字が少ないページが少しだけある）は対象にしない — 読んでも
// 図の中の文字が混ざるだけで、取り込みが遅くなるため。

import { visibleTextLength } from "../../lib/blank-text";

/** これより「見える文字」が少ないページを、文字の層が無いページとみなす */
export const OCR_THIN_PAGE_CHARS = 30;

/** 1 つの PDF で OCR にかける最大ページ数（ブラウザ版の Tesseract は 1 ページ数秒〜十数秒かかる） */
export const MAX_OCR_PAGES = 30;

/**
 * OCR で読むページ（0 始まりの番号）を返す。読まなくてよければ空配列。
 * 文字の層が薄いページが全体の半分以上のときだけ、その薄いページを先頭から MAX_OCR_PAGES まで返す。
 */
export function planPdfOcrPages(pageTexts: readonly string[], maxPages: number = MAX_OCR_PAGES): number[] {
  if (pageTexts.length === 0) return [];
  const thin: number[] = [];
  pageTexts.forEach((text, i) => {
    // 空白は数えない（文字の層の無いページでも、空白だけの項目が並ぶことがある）
    if (visibleTextLength(text.replace(/\s+/g, "")) < OCR_THIN_PAGE_CHARS) thin.push(i);
  });
  if (thin.length * 2 < pageTexts.length) return [];
  return thin.slice(0, Math.max(0, maxPages));
}
