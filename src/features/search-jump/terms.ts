// 検索の入力から、開いた先で探す語を取り出す。

import { parseQuery } from "../composer/search";

/** phrase は打ったとおりの本文の語（#ラベル・@作者は除く）、words はそれを空白で分けたもの */
export function searchJumpTerms(query: string): { phrase: string; words: string[] } {
  const phrase = parseQuery(query).text.trim();
  return { phrase, words: phrase ? phrase.split(/\s+/) : [] };
}
