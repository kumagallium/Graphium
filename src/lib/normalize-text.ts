// Unicode の正規化（NFKC・NFC）を、結合文字が長く続く文でも止まらないようにする。
//
// 正規化は結合文字の連なりを並べ替えるので、何万字も続くと時間が長さの 2 乗で伸びる。
// Unicode の Stream-Safe Text Format と同じく、30 字ごとに U+034F（結合書記素接合子）を挟んで
// 並べ替えの範囲を区切る。31 字以上続かない文は、素の normalize と同じ結果になる。

// 半角の濁点・半濁点（U+FF9E・U+FF9F）は \p{M} ではないが、NFKC で結合文字になるので一緒に数える
const FULL_MARK_RUN = /[\p{M}\uFF9E\uFF9F]{30}(?=[\p{M}\uFF9E\uFF9F])/gu;

const splitMarkRuns = (text: string): string => text.replace(FULL_MARK_RUN, "$&\u034F");

/** 先頭から max 字まで（UTF-16 で数える）。絵文字などの 2 つ組の途中では切らない */
export function clipText(text: string, max: number): string {
  return text.length > max ? text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : text;
}

export function normalizeNfkc(text: string): string {
  return splitMarkRuns(text).normalize("NFKC");
}

export function normalizeNfc(text: string): string {
  return splitMarkRuns(text).normalize("NFC");
}
