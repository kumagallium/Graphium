// 他人の決められる文（MCP の引数・LLM の出力・取り込んだ本文）に掛けても時間が伸びない走査。
//
// 「開きはあるが閉じが無い」形が並ぶと、正規表現は開きのたびに末尾まで読み直して 2 乗になる。
// ここでは「一致し得る開始位置」を前から 1 回の走査で絞り、その位置にだけ正規表現を掛ける。
// 一致の結果は元の正規表現と同じ。

/** 位置を前から順に尋ねて、そこ以降の最初の一致（無ければ末尾）を返す。from は増える順に呼ぶ */
function forward(text: string, search: (from: number) => number): (from: number) => number {
  let at = -1;
  return (from) => {
    if (at < from) {
      const hit = search(from);
      at = hit < 0 ? text.length : hit;
    }
    return at;
  };
}

/** `]]` で閉じられるかを調べる。返すのは最初の `]]` の位置と、そこから続く `]` の数 */
export function doubleCloseFinder(text: string): (from: number) => { at: number; run: number } | null {
  const next = forward(text, (from) => text.indexOf("]]", from));
  let runStart = -1;
  let runEnd = -1;
  return (from) => {
    const at = next(from);
    if (at >= text.length) return null;
    if (at < runStart || at >= runEnd) {
      runStart = at;
      runEnd = at;
      while (text[runEnd] === "]") runEnd++;
    }
    return { at, run: runEnd - at };
  };
}

/** from 以降で次に一致し得る開始位置を返す（無ければ -1）。from は増える順に呼ぶ */
export type StartFinder = (from: number) => number;

/**
 * `[[…]]` の参照が一致する開始位置（中身は `]]` を含めず、`]` で終わる中身は `]]]` になる）。
 * allowEmpty は中身が空の `[[]]` も数えるか
 */
export function bracketRefStarts(text: string, allowEmpty = false): StartFinder {
  const close = doubleCloseFinder(text);
  return (from) => {
    for (let at = text.indexOf("[[", from); at >= 0; at = text.indexOf("[[", at + 1)) {
      const c = close(at + 2);
      if (!c) return -1;
      if (c.run === 3 || (c.run === 2 && (allowEmpty || c.at > at + 2))) return at;
    }
    return -1;
  };
}

/** `[[source:<id>|<一節>]]` が一致する開始位置 */
export function sourceCitationStarts(text: string): StartFinder {
  const OPEN = "[[source:";
  const idStop = /[\]|]/g;
  const idEnd = forward(text, (from) => {
    idStop.lastIndex = from;
    return idStop.exec(text)?.index ?? -1;
  });
  const close = doubleCloseFinder(text);
  return (from) => {
    for (let at = text.indexOf(OPEN, from); at >= 0; at = text.indexOf(OPEN, at + 1)) {
      const d = idEnd(at + OPEN.length);
      if (d >= text.length) return -1;
      if (d === at + OPEN.length) continue;
      if (text[d] === "|") {
        const c = close(d + 1);
        if (c && c.run <= 3) return at;
      } else if (text[d + 1] === "]" && text[d + 2] !== "]") {
        return at;
      }
    }
    return -1;
  };
}

/**
 * 山かっこで囲んだ一節を `]` 1 つで閉じた引用（`[[source:<id>|<一節>]`）が一致する開始位置。
 * 対象は /\[\[source:[^\]|\n]+\|<[^<>\n]*>\](?!\])/g。閉じの無い開きや、同じ `|<` を指す開きが並んでも読み直さない
 */
export function wrappedCitationStarts(text: string): StartFinder {
  const OPEN = "[[source:";
  const idStop = /[\]|\n]/g;
  const idEnd = forward(text, (from) => {
    idStop.lastIndex = from;
    return idStop.exec(text)?.index ?? -1;
  });
  const passageStop = /[<>\n]/g;
  const passageEnd = forward(text, (from) => {
    passageStop.lastIndex = from;
    return passageStop.exec(text)?.index ?? -1;
  });
  return (from) => {
    for (let at = text.indexOf(OPEN, from); at >= 0; at = text.indexOf(OPEN, at + 1)) {
      const d = idEnd(at + OPEN.length);
      if (d >= text.length) return -1;
      if (d === at + OPEN.length || text[d] !== "|" || text[d + 1] !== "<") continue;
      // 同じ `|<` を指す開きは、どれも同じ所で終わる（終わらないなら、どれも一致しない）
      const e = passageEnd(d + 2);
      if (text[e] === ">" && text[e + 1] === "]" && text[e + 2] !== "]") return at;
    }
    return -1;
  };
}

/**
 * チャットの `[Source: "題"]`（引用符は有っても無くてもよい）が一致する開始位置。
 * 対象は /\[Source:(?:\s*"([^"\]]+)|([^"\]]+))"?\]/g。閉じの無い開きや余分な引用符が並んでも読み直さない
 */
export function sourceLabelStarts(text: string): StartFinder {
  const OPEN = "[Source:";
  const stop = /["\]]/g;
  const search = (from: number) => {
    stop.lastIndex = from;
    return stop.exec(text)?.index ?? -1;
  };
  const first = forward(text, search);
  const second = forward(text, search);
  const spaces = /\s*/y;
  return (from) => {
    for (let at = text.indexOf(OPEN, from); at >= 0; at = text.indexOf(OPEN, at + 1)) {
      const p = at + OPEN.length;
      const s = first(p);
      if (s >= text.length) return -1;
      if (s > p && (text[s] === "]" || text[s + 1] === "]")) return at;
      if (text[s] !== '"') continue;
      spaces.lastIndex = p;
      spaces.exec(text);
      if (spaces.lastIndex !== s) continue;
      const t = second(s + 1);
      if (t < text.length && t > s + 1 && (text[t] === "]" || text[t + 1] === "]")) return at;
    }
    return -1;
  };
}

/** `open([\s\S]+?)close`（中身は 1 字以上）が一致する開始位置 */
export function delimitedStarts(open: string, close: string): (text: string) => StartFinder {
  return (text) => {
    const lastClose = text.lastIndexOf(close);
    return (from) => {
      const at = text.indexOf(open, from);
      return at >= 0 && at + open.length + 1 <= lastClose ? at : -1;
    };
  };
}

/**
 * `open[^stop]+close` が一致する開始位置。stop は中身に入れない文字の式で、close の 1 字目を含むもの。
 * 中身は最初の stop で終わるので、そこが close でない開きは飛ばし、stop がもう無ければ探すのをやめる
 */
export function boundedStarts(open: string, stop: RegExp, close: string): (text: string) => StartFinder {
  return (text) => {
    const stopRe = new RegExp(stop.source, "g");
    const end = forward(text, (from) => {
      stopRe.lastIndex = from;
      return stopRe.exec(text)?.index ?? -1;
    });
    return (from) => {
      for (let at = text.indexOf(open, from); at >= 0; at = text.indexOf(open, at + 1)) {
        const d = end(at + open.length);
        if (d >= text.length) return -1;
        if (text.startsWith(close, d)) return at;
      }
      return -1;
    };
  };
}

/** 開きと閉じの組（`<sup>…</sup>` など。中身は空でもよい）が一致する開始位置。同じ組の閉じが後ろに無い開きは飛ばす */
export function pairedStarts(pairs: readonly (readonly [open: string, close: string])[]): (text: string) => StartFinder {
  return (text) => {
    const kinds = pairs.map(([open, close]) => ({
      length: open.length,
      lastClose: text.lastIndexOf(close),
      next: forward(text, (from) => text.indexOf(open, from)),
    }));
    return (from) => {
      let first = -1;
      for (const k of kinds) {
        const at = k.next(from);
        if (at + k.length <= k.lastClose && (first < 0 || at < first)) first = at;
      }
      return first;
    };
  };
}

/**
 * replace / matchAll にそのまま渡せる正規表現を作る。開始位置は finder で絞る。
 * re は g 付きで、finder の返す位置でしか一致しないものに限る
 */
export function linearRegExp(re: RegExp, finder: (text: string) => StartFinder): RegExp {
  class LinearRegExp extends RegExp {
    private scanned?: { text: string; from: number; find: StartFinder };

    override exec(text: string): RegExpExecArray | null {
      const from = this.lastIndex;
      let s = this.scanned;
      if (!s || s.text !== text || from < s.from) s = this.scanned = { text, from, find: finder(text) };
      s.from = from;
      for (let at = s.find(from); at >= 0; at = s.find(at + 1)) {
        this.lastIndex = at;
        const m = super.exec(text);
        if (m) return m;
      }
      this.lastIndex = 0;
      // 次の呼び出しは頭からになるので、持っている走査は捨てる
      this.scanned = undefined;
      return null;
    }
  }
  return new LinearRegExp(re.source, re.flags.includes("y") ? re.flags : `${re.flags}y`);
}

const SPACE_CHAR = /\s/;
const LINE_END_CHAR = /[\n\r\u2028\u2029]/;

/**
 * `[[k]]…[[/k]]`（k は kinds のどれか 1 字。中身は空でもよい）が一致する開始位置。
 * 同じ k の閉じが後ろに無い開きは飛ばす（閉じの無い開きが並ぶと、開きのたびに末尾まで読み直すため）
 */
export function taggedSpanStarts(kinds: string): (text: string) => StartFinder {
  return (text) => {
    const lastClose = [...kinds].map((k) => text.lastIndexOf(`[[/${k}]]`));
    return (from) => {
      for (let at = text.indexOf("[[", from); at >= 0; at = text.indexOf("[[", at + 1)) {
        const kind = kinds.indexOf(text.charAt(at + 2));
        if (kind >= 0 && text.charAt(at + 2) !== "" && text.startsWith("]]", at + 3) && at + 5 <= lastClose[kind]) return at;
      }
      return -1;
    };
  };
}

/**
 * 行頭（空白を挟んでもよい）の `[[label:xxx]]` が一致する開始位置。
 * 対象は /^\s*\[\[label:[a-z]+\]\]…/gm。空行が並ぶと、行頭のたびに同じ空白を読み直すので、印から逆に行頭を探す
 */
export function lineLabelStarts(text: string): StartFinder {
  const OPEN = "[[label:";
  return (from) => {
    for (let k = text.indexOf(OPEN, from); k >= 0; k = text.indexOf(OPEN, k + 1)) {
      // 印の形になっているものだけ（形の違う印では、どの行頭からも一致しない）
      let j = k + OPEN.length;
      while (j < text.length && text.charCodeAt(j) >= 97 && text.charCodeAt(j) <= 122) j++;
      if (j === k + OPEN.length || !text.startsWith("]]", j)) continue;
      // 印の手前の空白の連なり（from より前には戻らない）の中で、いちばん手前の行頭
      let w = k;
      while (w > from && SPACE_CHAR.test(text.charAt(w - 1))) w--;
      if (w === 0 || LINE_END_CHAR.test(text.charAt(w - 1))) return w;
      for (let i = w; i < k; i++) if (LINE_END_CHAR.test(text.charAt(i))) return i + 1;
    }
    return -1;
  };
}

/**
 * 末尾の改行を落とす。text.replace(/\r?\n+$/, "") と同じ結果を、後ろから 1 回読むだけで返す
 * （正規表現は、末尾でない所に改行が長く並ぶと 2 乗になる）
 */
export function dropTrailingNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 10) end--;
  if (end === text.length) return text;
  if (end > 0 && text.charCodeAt(end - 1) === 13) end--;
  return text.slice(0, end);
}

/**
 * 末尾の HTML コメント 1 つを、前後の空白ごと落とす。コメントの中身が inner（^…$ で書く。`<` を含まない形）に
 * 一致するときだけ。text.replace(/\s*<!--中身-->\s*$/, "") と同じ結果を、後ろから読んで返す
 */
export function dropTrailingComment(text: string, inner: RegExp): string {
  let end = text.length;
  while (end > 0 && SPACE_CHAR.test(text.charAt(end - 1))) end--;
  if (end < 7 || !text.startsWith("-->", end - 3)) return text;
  const open = text.lastIndexOf("<!--", end - 7);
  if (open < 0 || !inner.test(text.slice(open + 4, end - 3))) return text;
  let start = open;
  while (start > 0 && SPACE_CHAR.test(text.charAt(start - 1))) start--;
  return text.slice(0, start);
}

/**
 * 前の端から open の文字、後ろの端から close の文字を落とす。
 * 文字クラス 2 つの text.replace(/^[open]+|[close]+$/g, "") と同じ結果（正規表現は、末尾でない所の長い並びで 2 乗になる）
 */
export function trimChars(text: string, open: string, close: string): string {
  let start = 0;
  while (start < text.length && open.includes(text.charAt(start))) start++;
  let end = text.length;
  while (end > start && close.includes(text.charAt(end - 1))) end--;
  return start === 0 && end === text.length ? text : text.slice(start, end);
}

// ── ここから下の関数（replaceDelimited・linkReader・trimTrailingDotsAndSpaces・joinLines）は、
// save.mjs（scripts/claude-code-skill/save-to-graphium）に写しがある。片方を変えたらもう片方も直す。
// 一度見つけた位置を覚えて読み直さない。拾うものは、置き換える前の正規表現と同じ。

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
