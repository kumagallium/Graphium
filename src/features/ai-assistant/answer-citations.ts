// 回答の番号表（番号 → 題）の控え。
//
// 回答の本文には「知見（#4）」のように、出典の形に直されなかった番号が残ることがある。
// 番号は AI に渡した文脈ごとに振り直すので、その回答を作ったときの番号表でしか解決できない。
// 表示でリンクにするためだけに、この画面を開いている間だけ覚える（保存する形は変えない）。

/** 覚えておく回答の数。古いものから捨てる */
const MAX_ANSWERS = 200;

const byContent = new Map<string, ReadonlyMap<number, string>>();

/** 回答の本文と、その回答の番号表を控える */
export function rememberAnswerCitations(content: string, numberToTitle: ReadonlyMap<number, string>): void {
  if (numberToTitle.size === 0) return;
  byContent.delete(content);
  byContent.set(content, numberToTitle);
  if (byContent.size > MAX_ANSWERS) byContent.delete(byContent.keys().next().value!);
}

/** この回答の番号表。覚えていなければ undefined（番号は文字のまま出す） */
export function lookupAnswerCitations(content: string): ReadonlyMap<number, string> | undefined {
  return byContent.get(content);
}
