// データ素材（CSV など）と .xlsx から、検索の索引に載せる文字を取り出す
//
// 数値だけの行と、言葉が同じ行の繰り返しは載せない（lib/searchable-rows）。
// 索引づくりは裏で勝手に走るので、開くと重いファイルは読まずにあきらめる（名前では探せる）。

import { unzipSync } from "fflate";
import { readDisguisedText } from "../../lib/legacy-office/disguised";
import { searchableRows } from "../../lib/searchable-rows";

/** HTML などからタグを外すときに読む文字数の上限（索引に載せる量の上限は lib/searchable-rows） */
const READ_MAX_CHARS = 2_000_000;
/** .xlsx を展開した XML の合計の上限。圧縮で小さく見えるファイルが、裏で画面を止めるのを防ぐ */
export const XLSX_MAX_XML_BYTES = 20 * 1024 * 1024;

/** 区切りテキスト。文字コードは UTF-8・Shift_JIS・UTF-16 を見分ける。文字でなければ "" */
export function delimitedSearchText(bytes: Uint8Array): string {
  return readDisguisedText(bytes, { maxChars: READ_MAX_CHARS, linesWithWordsOnly: true }) ?? "";
}

/** .xlsx の全シート。大きすぎるものは "" */
export async function xlsxSearchText(bytes: Uint8Array): Promise<string> {
  let size = 0;
  // 中身を展開せずに、展開後の大きさだけを足す
  unzipSync(bytes, {
    filter: (file) => {
      if (/\.(xml|rels)$/i.test(file.name)) size += file.originalSize;
      return false;
    },
  });
  if (size > XLSX_MAX_XML_BYTES) return "";
  const { readXlsx } = await import("../office-import/xlsx");
  const { sheets } = readXlsx(bytes);
  const text = sheets.map((s) => `--- ${s.name} ---\n${s.csv}`).join("\n");
  return searchableRows(text);
}
