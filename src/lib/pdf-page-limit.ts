// PDF が名乗るページ数（/Pages /Count）は実際の中身と合わないことがあるので、上限を付ける。

/** 読む・並べるページ数の上限 */
export const MAX_PDF_PAGES = 20_000;

/** 名乗られたページ数を、0〜max の整数にする（整数でない・1 未満は 0） */
export function boundedPdfPageCount(claimed: unknown, max: number = MAX_PDF_PAGES): number {
  if (typeof claimed !== "number" || !Number.isInteger(claimed) || claimed < 1) return 0;
  return Math.min(claimed, max);
}
