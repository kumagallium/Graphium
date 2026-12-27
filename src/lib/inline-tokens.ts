// ナレッジページの 1 行を、引用・リンク・太字などの並びに切る（wiki-service の parseInlineCitations 用）。
//
// 1 本の正規表現で探すと、閉じの無い「[」が並んだ文で 2 乗になる。開きの位置ごとに閉じがあるかを
// 前から 1 回の走査で確かめ、一致する形だけを読む。
//
// 優先順: [[...]] > [text](url) > **bold** > *italic* > `code` > <sup>/<sub>
// - italic は単独 `*` の対なので、空白のみを内包しないよう制限する
// - bold/italic は最短マッチ（lazy）にして、`**foo** **bar**` のような連続パターンに対応
// - <sup>/<sub> も 1 つのトークンにする。文字として残すと、中の * 同士
//   （「A<sup>*</sup> と B<sup>*</sup>」）が斜体の対に化ける
// - 数式は呼ぶ側が目印（{{GWMATH_n}}）へ退避してあるので、式の中の * や _ はここに来ない
// - リンクの URL は 1 段の対になった丸括弧を含められる（Wikipedia の Foo_(bar) が
//   「Foo_(bar」と余った「)」に割れないように。CommonMark と同じ扱い）
// - 引用の題には `[` `]` が入ってよい（「[第三部] …」のような題）。題の途中の `]` は
//   「後ろに `]` が続かない `]`」として読み、終わりは「後ろに `]` が続かない `]]`」とする
//   （題が `]` で終わると `…[1]]]` と 3 つ並ぶので、手前の `]` は題に含める）

import { doubleCloseFinder } from "./linear-scan";

/** m[0] = 全体、1 = 引用の題、2・3 = リンクの文字と URL、4 = 太字、5 = 斜体、6 = コード、7 = sup / sub の名前 */
export type InlineToken = (string | undefined)[] & { 0: string; index: number };

/** 太字・斜体・コード・sup/sub（どれも次の記号かタグで読み終わる） */
const OTHER_RE = /\*\*([^*]+?)\*\*|\*([^*\s](?:[^*]*?[^*\s])?)\*|`([^`]+?)`|<(sup|sub)(?:\s[^<>]*)?>(?:(?!<\/?(?:sup|sub)\b)[^\n])+?<\/\4\s*>/iy;

/** リンクの URL の閉じ「)」の位置（中身は 1 字以上。丸括弧は 1 段の対だけ）。無ければ -1 */
function urlCloseFinder(text: string): (start: number) => number {
  const paren = /[()]/g;
  const nextParen = (from: number) => {
    paren.lastIndex = from;
    return paren.exec(text)?.index ?? -1;
  };
  let lastStart = -1;
  let lastEnd = -1;
  return (start) => {
    if (start === lastStart) return lastEnd;
    lastStart = start;
    lastEnd = -1;
    for (let i = start; ; ) {
      const at = nextParen(i);
      if (at < 0) break;
      if (text[at] === ")") {
        if (at > start) lastEnd = at;
        break;
      }
      const close = nextParen(at + 1);
      if (close < 0 || text[close] !== ")") break;
      i = close + 1;
    }
    return lastEnd;
  };
}

export function* inlineTokens(text: string): Generator<InlineToken> {
  const candidate = /\[|\*|`|<su[pb]/gi;
  const doubleClose = doubleCloseFinder(text);
  const urlClose = urlCloseFinder(text);
  let labelEnd = -1;
  const token = (index: number, end: number, groups: (string | undefined)[]) =>
    Object.assign([text.slice(index, end), ...groups], { index }) as InlineToken;

  for (let c = candidate.exec(text); c; c = candidate.exec(text)) {
    const at = c.index;
    let found: InlineToken | null = null;
    if (text[at] !== "[") {
      OTHER_RE.lastIndex = at;
      const m = OTHER_RE.exec(text);
      if (m) found = token(at, at + m[0].length, [undefined, undefined, undefined, m[1], m[2], m[3], m[4]]);
    } else {
      if (text[at + 1] === "[") {
        const close = doubleClose(at + 2);
        if (close && (close.run === 3 || (close.run === 2 && close.at > at + 2))) {
          const titleEnd = close.at + close.run - 2;
          found = token(at, titleEnd + 2, [text.slice(at + 2, titleEnd)]);
        }
      }
      if (!found) {
        if (labelEnd < at + 1) {
          const next = text.indexOf("]", at + 1);
          labelEnd = next < 0 ? text.length : next;
        }
        if (labelEnd > at + 1 && text[labelEnd + 1] === "(") {
          const close = urlClose(labelEnd + 2);
          if (close >= 0) {
            found = token(at, close + 1, [undefined, text.slice(at + 1, labelEnd), text.slice(labelEnd + 2, close)]);
          }
        }
      }
    }
    if (found) {
      // OTHER_RE は呼ぶ側の処理をまたいで使い回すので、位置は先に控える
      candidate.lastIndex = at + found[0].length;
      yield found;
    }
  }
}
