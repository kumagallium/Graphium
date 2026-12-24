// 閉じない記号や長い連続があっても、長さに比例した時間で終わる文字列の探し方。
//
// `/\\\[([\s\S]+?)\\\]/g` のような正規表現は、閉じる記号が無いと開く記号ごとに末尾まで読み直し、
// 長さの 2 乗の時間が掛かる（取り込んだ文章や AI の出力で、画面や保存が止まる）。ここの関数は、
// 一度見つけた位置を覚えて読み直さない。拾うものは、置き換える前の正規表現と同じ。
// save.mjs（scripts/claude-code-skill/save-to-graphium）に写しがある。片方を変えたらもう片方も直す。

/** ch の次の位置を返す関数を作る（無ければ文字列の長さ）。from は呼ぶたびに同じか大きくすること */
function nextIndexFinder(text: string, ch: string): (from: number) => number {
  let at = -1;
  return (from) => {
    if (at < from) {
      const found = text.indexOf(ch, from);
      at = found === -1 ? text.length : found;
    }
    return at;
  };
}

/**
 * open … close で挟まれた所（中身は 1 文字以上・最短）を replacer の返り値に置き換える。
 * barrier を渡すと、その文字をまたぐものは拾わない。
 */
export function replaceDelimited(
  text: string,
  open: string,
  close: string,
  replacer: (full: string, inner: string) => string,
  barrier?: string,
): string {
  const nextClose = nextIndexFinder(text, close);
  const nextBarrier = barrier === undefined ? () => text.length : nextIndexFinder(text, barrier);
  const out: string[] = [];
  let copied = 0;
  let start = text.indexOf(open);
  while (start !== -1) {
    const innerStart = start + open.length;
    const end = nextClose(innerStart + 1);
    if (end >= text.length) break;
    if (nextBarrier(innerStart) < end) {
      start = text.indexOf(open, start + 1);
      continue;
    }
    const stop = end + close.length;
    out.push(text.slice(copied, start), replacer(text.slice(start, stop), text.slice(innerStart, end)));
    copied = stop;
    start = text.indexOf(open, stop);
  }
  out.push(text.slice(copied));
  return out.join("");
}

/**
 * text の at の位置から始まる `[文字](URL)` を読む関数を作る（無ければ null）。
 * at は呼ぶたびに大きくすること。
 */
export function linkReader(text: string): (at: number) => { label: string; href: string; length: number } | null {
  const nextBracket = nextIndexFinder(text, "]");
  const nextParen = nextIndexFinder(text, ")");
  const nextLineInLabel = nextIndexFinder(text, "\n");
  const nextLineInHref = nextIndexFinder(text, "\n");
  return (at) => {
    if (text[at] !== "[") return null;
    const labelStart = at + 1;
    const labelEnd = nextBracket(labelStart);
    if (labelEnd === labelStart || nextLineInLabel(labelStart) < labelEnd || text[labelEnd + 1] !== "(") return null;
    const hrefStart = labelEnd + 2;
    const hrefEnd = nextParen(hrefStart);
    if (hrefEnd >= text.length || hrefEnd === hrefStart || nextLineInHref(hrefStart) < hrefEnd) return null;
    return { label: text.slice(labelStart, labelEnd), href: text.slice(hrefStart, hrefEnd), length: hrefEnd + 1 - at };
  };
}

/** 末尾のドットと空白を落とす */
export function trimTrailingDotsAndSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && /[.\s]/.test(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/** 改行を、その前後の空白ごと空白 1 つにする（前後の空白・改行・前後の空白、という正規表現での置き換えと同じ結果） */
export function joinLines(text: string): string {
  return text.replace(/\s+/g, (run) => (run.includes("\n") ? " " : run));
}
