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

/** 文字認識の既定の言語（日本語＋英語）。src/lib/ocr.ts の DEFAULT_OCR_LANG と同じ */
export const PDF_OCR_DEFAULT_LANGS = "jpn+eng";

/**
 * 1 ページ目を読んだ結果から、残りのページを読む言語を決める。
 * 日本語＋英語で英語の論文を読むと、斜体や式の所に日本語の字が混ざる（「(R,R)」が「( 丸 , 丸 )」など）。
 * 英字が十分あって、日本語の字が 5% 未満なら英語だけで読む。それ以外は既定のまま。
 * （デスクトップ版の端末内 OCR（PP-OCR）は言語を指定しないので、この選択は Tesseract にだけ効く）
 */
export function pickPdfOcrLangs(firstPageText: string): string {
  const cjk = (firstPageText.match(/[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/g) ?? []).length;
  const latin = (firstPageText.match(/[A-Za-z]/g) ?? []).length;
  if (latin < 200) return PDF_OCR_DEFAULT_LANGS;
  return cjk / (cjk + latin) < 0.05 ? "eng" : PDF_OCR_DEFAULT_LANGS;
}
