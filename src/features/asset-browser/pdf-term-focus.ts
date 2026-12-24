// 検索の語で PDF を開いたときに、最初の出現を探す。

import { searchPages, type PdfSearchMatch } from "./pdf-search";
import { searchJumpTerms } from "../search-jump/terms";

/**
 * 語のある最初の場所。まず打ったとおりの並びで、無ければ打った順に 1 語ずつ探す。
 * ページは順不同に描き上がるので、先頭から描き終わったところまでだけを見る。
 * まだ描けていないページがあって見つからないときは null（次の描画でもう一度呼ぶ）。
 */
export function findFirstTermMatch(
  pageEls: Array<[number, Element]>,
  query: string,
  numPages: number,
): PdfSearchMatch | null {
  const { phrase, words } = searchJumpTerms(query);
  if (!phrase) return null;
  const byNumber = new Map(pageEls);
  const ready: Array<[number, Element]> = [];
  for (let n = 1; n <= numPages; n++) {
    const el = byNumber.get(n);
    if (!el?.querySelector(".textLayer .endOfContent")) break;
    ready.push([n, el]);
  }
  const whole = searchPages(ready, phrase, false)[0];
  if (whole) return whole;
  // 1 語ずつの予備は、全ページが描けてから（後ろのページに全体の一致があるかもしれない）
  if (ready.length < numPages) return null;
  for (const word of words) {
    const match = searchPages(ready, word, false)[0];
    if (match) return match;
  }
  return null;
}
