// 行の中の「引用符の文字列」と「# から行末の注釈」を分ける 1 回の走査。
// 正規表現で書くと、閉じない引用符が並ぶ長い行で長さの 2 乗の時間がかかるため。結果は元の正規表現と同じ

/** 正規表現の `.` に当たらない文字（改行の類） */
const isTerminator = (c: string) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";

/**
 * 文字列（quotes のどれかで囲んだもの）と注釈（# から末尾）の範囲。
 * 後ろに改行の類がある # は注釈にしない（`#.*$` と同じ。行末に \r の残った行でも、読み方を前と変えない）
 */
export function quotedSpans(line: string, quotes: string): [number, number][] {
  const spans: [number, number][] = [];
  let lastBreak = line.length - 1;
  while (lastBreak >= 0 && !isTerminator(line[lastBreak])) lastBreak--;
  // 閉じなかった引用符より手前の同じ引用符は、同じ所で失敗するので読み直さない
  const failedUntil = new Map<string, number>();
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "#" && i > lastBreak) {
      spans.push([i, line.length]);
      break;
    }
    if (!quotes.includes(c) || i < (failedUntil.get(c) ?? 0)) continue;
    let j = i + 1;
    let closed = false;
    while (j < line.length) {
      if (line[j] === c) {
        closed = true;
        break;
      }
      if (line[j] === "\\") {
        if (j + 1 >= line.length || isTerminator(line[j + 1])) break;
        j += 2;
        continue;
      }
      j++;
    }
    if (closed) {
      spans.push([i, j + 1]);
      i = j;
    } else failedUntil.set(c, j);
  }
  return spans;
}
