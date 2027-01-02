// ファイルへの書き出しで、本文の文字が Markdown の記法に化けないようにする。
//
// AI に渡す本文には使わない（blocks-to-markdown.ts の forExport のときだけ通る）。
// 読みやすさのため、解釈されるところだけを変える（"5 < 7"・"-5 ℃"・単独の *・snake_case はそのまま）。
// 解釈の条件は取り込み側（BlockNote の markdownToHtml.ts）に合わせる。

import { INLINE_MATH_RE } from "../math/markdown-math";

type InlineItem = Record<string, any>;

/** 記法の判定に使わない文字の代わり（空白でも英数字でもない） */
const OPAQUE = "\uFFFC";

/** 数式と素の URL。中の記号は変えない */
const PROTECTED_RES = [
  /\$\$[\s\S]+?\$\$/g,
  /\\\([^\n]*?\\\)/g,
  /\\\[[\s\S]*?\\\]/g,
  INLINE_MATH_RE,
  /(?:https?:\/\/|www\.)[!-;=?-~]*[^\s<>*_.,:;!?'")\u0080-\uFFFF]/g,
];

function protect(text: string): string {
  let out = text;
  for (const re of PROTECTED_RES) {
    out = out.replace(new RegExp(re.source, re.flags), (m) => OPAQUE.repeat(m.length));
  }
  return out;
}

/** 行頭で見出し・引用・箇条書き・番号・区切り線になる位置（変える文字の番地） */
function lineStartTarget(line: string): number | null {
  if (/^ {0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/.test(line)) return line.search(/\S/);
  const m = line.match(/^[ \t]{0,3}(?:>|#{1,6}(?=\s)|[-+*](?=\s)|\d+(?=[.)]\s))/);
  if (!m) return null;
  if (/\d$/.test(m[0])) return m[0].length; // 番号は後ろの . ) を変える
  return line.search(/\S/);
}

/** 取り込み側が斜体・太字と読む開きの記号を探して、変える番地に足す */
function markEmphasisOpeners(v: string, edits: Map<number, string>): void {
  const n = v.length;
  const isWordChar = (c: string | undefined) => !!c && /\w/.test(c);
  const noCloser = new Set<string>();
  const isRaw = (at: number, delim: string) => {
    for (let k = 0; k < delim.length; k++) if (v[at + k] !== delim[0] || edits.has(at + k)) return false;
    return true;
  };
  const hasCloser = (from: number, delim: string): boolean => {
    const d = delim[0];
    for (let j = from; j < n; j++) {
      if (edits.has(j)) continue;
      if (!isRaw(j, delim) || v[j - 1] === " " || v[j - 1] === "\t" || j === from) continue;
      if (delim.length === 1) {
        if ((v[j - 1] === d && !edits.has(j - 1) && v[j - 2] !== "\\") || (v[j + 1] === d && !edits.has(j + 1))) continue;
      }
      return true;
    }
    return false;
  };

  for (let i = 0; i < n; i++) {
    if (edits.has(i)) continue;
    const c = v[i];
    if (c !== "*" && c !== "_") continue;
    for (const len of [3, 2, 1]) {
      const delim = c.repeat(len);
      if (!isRaw(i, delim) || noCloser.has(delim)) continue;
      // 単語の中の _ は強調にならない
      if (c === "_" && isWordChar(v[i - 1]) && isWordChar(v[i + len])) continue;
      const after = v[i + len];
      if (after === undefined || after === " " || after === "\t") continue;
      if (!hasCloser(i + len, delim)) {
        noCloser.add(delim);
        continue;
      }
      for (let k = 0; k < len; k++) edits.set(i + k, `\\${c}`);
      i += len - 1;
      break;
    }
  }
}

/**
 * 1 ブロック分の inline を書き換える（渡した要素の text を直接変える）。
 * isUserText が false の要素（こちらが組み立てた記法・コード）は変えず、判定上も中身を見ない。
 * atLineStart は、先頭の行が行頭の記法として読まれる位置か（段落・引用）。2 行目以降は常に行頭。
 */
export function escapeInlineTexts(
  items: InlineItem[],
  isUserText: (item: InlineItem) => boolean,
  options: { atLineStart: boolean; lineStarts: boolean },
): void {
  let original = "";
  const spans: { item: InlineItem; start: number; end: number }[] = [];
  for (const item of items) {
    if (item.type === "text" && isUserText(item)) {
      spans.push({ item, start: original.length, end: original.length + item.text.length });
      original += item.text;
    } else {
      original += OPAQUE;
    }
  }
  if (spans.length === 0) return;

  const v = protect(original);
  const edits = new Map<number, string>();

  for (let i = v.indexOf("<"); i >= 0; i = v.indexOf("<", i + 1)) {
    // タグや自動リンクとして読まれる形だけ。\< は取り込み側が解さないので文字参照にする
    if (/[A-Za-z/!?]/.test(original[i + 1] ?? "")) edits.set(i, "&lt;");
  }

  if (options.lineStarts) {
    let start = 0;
    for (const line of v.split("\n")) {
      if (start > 0 || options.atLineStart) {
        const at = lineStartTarget(line);
        if (at !== null) edits.set(start + at, `\\${v[start + at]}`);
      }
      start += line.length + 1;
    }
  }

  // 打たれた \ が次の記号のエスケープと読まれるなら 2 つにする（足した \ を打ち消さないためにもなる）
  for (let i = v.indexOf("\\"); i >= 0; i = v.indexOf("\\", i + 1)) {
    if ("\\`*_{}[]()#+-.!~|>\n".includes(v[i + 1] || " ")) edits.set(i, "\\\\");
  }

  markEmphasisOpeners(v, edits);
  // 太字・斜体の中の * は、外側の記号と組にならないようすべて変える
  for (const { item, start, end } of spans) {
    if (!item.styles?.bold && !item.styles?.italic) continue;
    for (let i = start; i < end; i++) if (v[i] === "*" && !edits.has(i)) edits.set(i, "\\*");
  }

  if (edits.size === 0) return;

  for (const { item, start, end } of spans) {
    let text = "";
    for (let i = start; i < end; i++) text += edits.get(i) ?? original[i];
    item.text = text;
  }
}

/** 題など、文字列 1 本を見出しの中に置くためのエスケープ */
export function escapeHeadingText(text: string): string {
  const item = { type: "text", text, styles: {} };
  escapeInlineTexts([item], () => true, { atLineStart: false, lineStarts: false });
  return item.text;
}
