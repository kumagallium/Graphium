// ナレッジの正本（wikiMeta.topicMarkdown）の行と、ページのブロックを、同じ形に直して見比べるための部品
//
// 正本の 1 行は、ページの 1 ブロックになる（wiki-service.ts の convertSectionsToBlocks）。ただし、途中に別行立ての
// 数式（`$$ … $$`）がある行は、数式と、その前後の文に分かれる。書き方の違いは次のとおり:
// - 引用 `[[source:<id>|<一節>]]` は、ページでは青い `@題` になる。見出しと太字の中では `[[題]]` の文字のまま
// - 書式の記号（`**`・行の頭の `- ` など）は、ページでは文字に出ない
// そこで、どちらも「比べる形の文字」と「そのあいだにある引用」に分ける。

import { parseClosedHeadingLine } from "../../lib/markdown-heading-line";
import { normalizeNfc } from "../../lib/normalize-text";
import { pushToFreeSlot, takenSlots } from "../../lib/placeholder-slots";
import { unescapeScriptTagText } from "../../lib/script-styles";
import { SOURCE_CITATION_RE, UNVERIFIED_PASSAGE_NOTE, splitPassage } from "../../lib/source-citations";
import { HEADING_LABEL_RE } from "../block-link/mention-menu";
import { inlineContentToText } from "../markdown-export/inline-text";
import { INLINE_MATH_RE, mathBlockToMarkdown, stashMath } from "../math/markdown-math";
import { PASSAGE_MARK_RE, RAW_CITATION_RE } from "../wiki/repair-raw-citations";
import { DISAGREEMENT_HEADING_RE, isReferencesHeading } from "../wiki/section-headings";

/** 正本の引用 1 つ。資料の id を持つもの（`[[source:<id>|<一節>]]`）と、題だけのもの（`[[題]]`） */
export type Citation = { raw: string; sourceId?: string; title?: string; passage?: string; unverified?: boolean };

/** ページの `@題` 1 つ。label は nameKey の形。isRaw は、`[[題]]` の文字のまま出ているもの（リンクの記録が無い） */
export type Mention = { label: string; isRaw?: boolean };

/** 比べる形の文字と、そのあいだにある引用（at は、何文字目の後ろにあるか） */
export type Lined<T> = { text: string; marks: { at: number; item: T }[] };

/** 正本の行のうち、ページの 1 ブロックになる分 */
export type LinePiece = Lined<Citation> & {
  /** 引用で区切った文字のうち、いちばん長いもの。これが無いブロックは、この行ではない */
  longest: string;
  /** 画面に出ない行（空の行・参考文献の見出し） */
  silent: boolean;
  /** 食い違いの節の行。ページでは、引用の後ろに資料の日付が付く */
  isDated: boolean;
};

/** 正本の 1 行。文字と引用は、pieces をつないだもの（文は、途中の数式をまたぐ） */
export type TopicLine = Lined<Citation> & {
  /** 元の書き方のままの 1 行 */
  raw: string;
  pieces: LinePiece[];
};

/** `@` の後ろの名前を、比べる形にする（🤖 は AI が書いたページの印） */
export const nameKey = (label: string) => normalizeNfc(label).replace(/^\s*🤖/u, "").trim();

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };

const CITATION_SLOT = /\{\{GWCITE_(\d+)\}\}/g;
const MATH_SLOT = /\{\{GWMATH_(\d+)\}\}/g;
/**
 * 数式の中に残った、別の数式の目印（stashMath）の、比べる形。ページにも目印のまま出るので、中の式は分からない。
 * 番号は、前の行の数式を消すと変わるので外す
 */
export const HIDDEN_MATH = "{{GWMATH}}";

/** 1 行の中で閉じている上付き・下付き */
const SCRIPT_PAIR = /<(su[bp])\b[^<>]*>((?:(?!<\/?su[bp]\b)[^\n])+?)<\/\1\s*>/gi;

/**
 * 上付き・下付きの中の数式を、タグの外に出す。ページの数式には書式が付かず、前後の文字だけが上付き・下付きになる
 * （wiki-service.ts の pushFormattedText）
 */
const liftMath = (text: string): string =>
  text.replace(SCRIPT_PAIR, (_pair, tag: string, inner: string) =>
    inner
      .split(INLINE_MATH_RE)
      .map((part, i) => (i % 2 === 1 ? `$${part}$` : part && `<${tag}>${part}</${tag}>`))
      .join(""),
  );

/**
 * 文字を、比べる形にする。書式の記号・空白・かっこの違いでは食い違わせない。
 * 小数点・マイナス・不等号などは残す（「1.5」と「15」、「-20」と「20」は違う文）。
 */
export function plainText(text: string): string {
  return (
    liftMath(normalizeNfc(text))
      // 文字が URL そのもののリンクは 1 回だけ数える
      .replace(/\[([^[\]]+)\]\(\1\)/g, "$1")
      // 上付き・下付きは、続く分を 1 つにして印に替える（10⁵ と 105 は違う）
      .replace(/<\/su([bp])><su\1>/gi, "")
      .replace(/<(\/?)su([bp])\b[^<>]*>/gi, (_tag, close: string, kind: string) => (close ? "" : /p/i.test(kind) ? "^" : "_"))
      .replace(/&(?:amp|lt|gt);/g, (entity) => ENTITIES[entity])
      .replace(MATH_SLOT, HIDDEN_MATH)
      .replace(/[\s*`[\]()$\\#]+/g, "")
  );
}

/** 行の頭の印（見出し・箇条書き）。`- - …` のように重なることがある */
const LINE_MARKS = /^\s*(?:(?:#+|[-+])\s+)+/;
/**
 * 番号つきの行の番号。ページの文字に出ないのは、行の頭にあるものだけ（`- 1998. 年に…` の 1998 は出る）。
 * wiki-service.ts の parseMarkdownNumbered が番号つきと読む行に合わせる（行の終わりに `\r` が残る行は、ふつうの段落になる）
 */
const LINE_NUMBER = /^\d+\.\s+(?=.+$)/;

/** 文字と引用の並びを、比べる形にする */
export function lineUp<T extends object>(parts: readonly (string | T)[]): Lined<T> {
  const lined: Lined<T> = { text: "", marks: [] };
  let run = "";
  const flush = () => {
    const isHead = lined.text === "" && lined.marks.length === 0;
    // 記号の前の `\` も外す（残すと、すぐ後ろの `$` が数式の始まりに見えない）
    lined.text += plainText(isHead ? run.replace(/\\?[*`]/g, "").replace(LINE_MARKS, "") : run);
    run = "";
  };
  for (const part of parts) {
    if (typeof part === "string") {
      run += part;
      continue;
    }
    flush();
    lined.marks.push({ at: lined.text.length, item: part });
  }
  flush();
  return lined;
}

/** 文になる文字があるか。引用に句読点やかっこが付いただけの行は、引用だけの行と同じ */
export const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** 文の終わりになりうる記号。続けて書いたものは 1 つにまとめる（`|` は表のマスの区切り） */
const STOPS = /[。.．!！?？|]+/gu;
/** 後ろに大文字やかな・漢字が来ても、文が終わったとは限らない語（`vs. B`・`et al. の`・`Fig. S1`・`J. Smith`・`a.u. で`） */
const ABBREVIATION =
  /(?:vs|cf|etal|etc|ca|approx|resp|esp|incl|excl|avg|max|temp|conc|dil|aq|sat|deg|wt|vol|[Ff]igs?|[Ee]qs?|[Rr]efs?|[Nn]os?|(?:^|\.)\p{L}|(?:^|[^\p{Lu}\p{Nd}°])\p{Lu}\p{Ll}{0,5})$/u;

/** 引用が受け持つ文（引用のある文と、となりの、引用の無い文）。before は引用の前、after は後ろ */
export type Scope = { before: string; after: string };

/**
 * 1 行（1 ブロック）の中の、文の終わり。言い切れないものは、文の続きとみなす。続きとみなすと、どちらの文を
 * 直しても両方の一節が落ちる（終わりと読み違えると、同じ文のもう 1 つの引用の一節に、直す前の値が残る）。
 */
const sentenceEndsIn = (text: string) =>
  [...text.matchAll(STOPS)].flatMap(({ index: from, 0: stop }) => {
    const to = from + stop.length;
    const next = text.slice(to, to + 2);
    const isEnd =
      next === "" ||
      stop.includes("|") ||
      (/[。！？]/.test(stop)
        ? !/^[」』）】〉》”’"']/.test(next) // かっこの中の文が終わっただけ（`「低い。」とされ`）
        : /^[\p{Lu}\p{Lo}]/u.test(next) && !ABBREVIATION.test(text.slice(Math.max(0, from - 8), from)));
    return isEnd ? [{ from, to }] : [];
  });

/** 1 行の引用ごとの、受け持つ文 */
export function scopesOf({ text, marks }: Lined<unknown>): Scope[] {
  const ends = sentenceEndsIn(text);
  // 引用のある文の番号。文の終わりの後ろに書いた引用（`…した。[[…]]`）は、その文のもの
  let n = 0;
  const own = marks.map(({ at }) => {
    while (ends[n]?.to < at) n += 1;
    return n;
  });
  const cited = [...new Set(own)];
  const last = ends[ends.length - 1];
  return marks.map(({ at }, k) => {
    const nth = cited.indexOf(own[k]);
    const from = nth > 0 ? ends[cited[nth - 1]].to : 0;
    // 最後の句点は入れない（句点だけを消しても、同じ文）
    const end = nth < cited.length - 1 ? ends[cited[nth + 1] - 1] : last?.to === text.length ? last : undefined;
    return { before: text.slice(from, at), after: text.slice(at, end?.from) };
  });
}

/**
 * citations のうち、受け持つ文がページにそのまま残っているものを、引用の位置（block 番目のブロックの at 文字目）
 * から引く関数を作る。ページの文は上から続けて読む（段落を分けても、つないでも、同じ文に見える）。
 */
export function intactIn<T extends { scope: Scope }>(
  blocks: readonly Lined<unknown>[],
  citations: readonly T[],
): (block: number, at: number) => T[] {
  const starts: number[] = [];
  const edges = new Set([0]);
  let text = "";
  for (const block of blocks) {
    const start = text.length;
    starts.push(start);
    text += block.text;
    for (const { from, to } of sentenceEndsIn(block.text)) edges.add(start + from).add(start + to);
    edges.add(text.length);
  }

  const sameScope = new Map<string, T[]>();
  for (const citation of citations) {
    const { before, after } = citation.scope;
    const key = `${before.length}:${before}${after}`;
    const same = sameScope.get(key);
    if (same) same.push(citation);
    else sameScope.set(key, [citation]);
  }
  const found = new Map<number, T[][]>();
  for (const same of sameScope.values()) {
    const { before, after } = same[0].scope;
    const whole = before + after;
    for (let from = hasWords(whole) ? text.indexOf(whole) : -1; from >= 0; from = text.indexOf(whole, from + 1)) {
      if (!edges.has(from) || !edges.has(from + whole.length)) continue;
      const here = from + before.length;
      found.set(here, [...(found.get(here) ?? []), same]);
    }
  }
  return (block, at) =>
    (found.get(starts[block] + at) ?? [])
      .flat()
      // 前のブロックの終わりと、次のブロックの頭は、同じ位置になる。文と同じブロックにある引用だけを見る
      .filter(({ scope }) => (scope.before ? at > 0 : at < blocks[block].text.length));
}

/** ブロックごとの分を、1 行につなぐ */
function joinPieces(pieces: readonly LinePiece[]): Lined<Citation> {
  const line: Lined<Citation> = { text: "", marks: [] };
  for (const { text, marks } of pieces) {
    for (const { at, item } of marks) line.marks.push({ at: line.text.length + at, item });
    line.text += text;
  }
  return line;
}

/** 正本を行に分ける。複数の行にまたがる数式は、ページと同じく 1 つの行にする */
export function topicLinesOf(markdown: string): TopicLine[] {
  // 引用を先に目印へ替える（一節の中の `$` や改行を、数式や行の区切りと読まないため）
  const citations: Citation[] = [];
  const taken = takenSlots(markdown, "GWCITE");
  const hide = (citation: Citation) => `{{GWCITE_${pushToFreeSlot(citations, citation, taken)}}}`;
  const masked = markdown
    .replace(SOURCE_CITATION_RE, (raw: string, id: string, passage?: string) => hide({ raw, sourceId: id.trim(), ...splitPassage(passage) }))
    .replace(RAW_CITATION_RE, (raw: string, title: string) => hide({ raw, title: nameKey(title) }));
  const written: string[] = [];
  const { text, math } = stashMath(masked, written);

  let isDated = false;
  const pieceOf = (line: string): LinePiece => {
    // 数式は `$` で囲んで読む（`- x` で始まる式のマイナスを、箇条書きの印と読まないため）
    const written = line.replace(LINE_NUMBER, "").replace(MATH_SLOT, (slot, n: string) => {
      const formula = math[Number(n)];
      return formula ? `$${formula.latex}$` : slot;
    });
    // 引用で区切る前に通す（1 つの上付きの中に、数式と引用が並ぶことがある）
    const shown = liftMath(written);
    const parts: (string | Citation)[] = [];
    let from = 0;
    for (const slot of shown.matchAll(CITATION_SLOT)) {
      const citation = citations[Number(slot[1])];
      if (!citation) continue; // 本文にもともとあった、同じ形の文字
      parts.push(shown.slice(from, slot.index), citation);
      from = slot.index + slot[0].length;
    }
    parts.push(shown.slice(from));
    const lined = lineUp(parts);
    const cuts = [...lined.marks.map(({ at }) => at), lined.text.length];
    const runs = cuts.map((to, i) => lined.text.slice(cuts[i - 1] ?? 0, to));
    const heading = line.startsWith("#") ? parseClosedHeadingLine(line) : null;
    if (/^#{1,6}\s/.test(line.trim())) isDated = DISAGREEMENT_HEADING_RE.test(line.trim());
    return {
      ...lined,
      longest: runs.reduce((a, b) => (b.length > a.length ? b : a)),
      isDated: isDated && heading === null,
      silent: (lined.text === "" && lined.marks.length === 0) || (heading !== null && isReferencesHeading(heading.text)),
    };
  };

  const isDisplay = (n: string) => math[Number(n)]?.display === true;
  // 別行立ての数式の前後には、stashMath が空行を足している。外して、もとの行に戻す。奇数番目は、数式の番号
  const runs = text.split(MATH_SLOT);
  for (let i = 1; i < runs.length; i += 2) {
    if (!isDisplay(runs[i])) continue;
    runs[i - 1] = runs[i - 1].replace(/\n\n$/, "");
    runs[i + 1] = runs[i + 1].replace(/^\n\n/, "");
  }
  return runs
    .map((run, i) => (i % 2 === 0 ? run : `{{GWMATH_${run}}}`))
    .join("")
    .split("\n")
    .map((line) => {
      const pieces = line
        .replace(MATH_SLOT, (slot, n: string) => (isDisplay(n) ? `\n${slot}\n` : slot))
        .split("\n")
        .filter((piece, _i, all) => piece.trim() || all.length === 1)
        .map(pieceOf);
      const raw = line
        .replace(MATH_SLOT, (slot, n: string) => written[Number(n)] ?? slot)
        .replace(CITATION_SLOT, (slot, n: string) => citations[Number(n)]?.raw ?? slot);
      return { ...joinPieces(pieces), raw, pieces };
    });
}

/** 引用の後ろに出る「一節が見つからない」の注記。本文の文ではない */
const PASSAGE_NOTES: ReadonlySet<unknown> = new Set(Object.values(UNVERIFIED_PASSAGE_NOTE));

const isBlueText = (item: any): boolean =>
  item?.type === "text" && item.styles?.textColor === "blue" && typeof item.text === "string";

/** 名前の後ろに続けて書かれた文字の頭になれるもの（名前の途中で切らないため） */
const AFTER_NAME = /^(?:$|[\s\p{P}\p{S}])/u;

/**
 * 青い文字のかたまりを `@題` に切り分ける。続けて入れた `@A@B` は 1 つの文字になっていて、`@A` に続けて
 * 書いた文も青い。names は知っている名前（長い順）。
 */
function cutMentions(blue: string, names: readonly string[]): (string | Mention)[] {
  const parts: (string | Mention)[] = [];
  let rest = normalizeNfc(blue);
  for (;;) {
    const at = rest.indexOf("@");
    if (at < 0) return [...parts, rest];
    parts.push(rest.slice(0, at));
    const body = rest.slice(at + 1).replace(/^\s*🤖\s*/u, "");
    const known = names.find((name) => body.startsWith(name) && AFTER_NAME.test(body.slice(name.length, name.length + 2)));
    const next = body.indexOf("@");
    const label = known ?? (next < 0 ? body : body.slice(0, next));
    // `@## 条件` は、このページの見出しへの参照。資料の引用ではない（known は、題の無い資料の "" のこともある）
    if (!known && HEADING_LABEL_RE.test(body)) parts.push(`@${label}`);
    else parts.push({ label: nameKey(label) });
    rest = body.slice(label.length);
  }
}

/** 文字のまま残った引用 `[[題]]`（見出し・太字の中）を切り分ける。題の無い資料では `[[]]` になっている */
function cutRawCitations(run: string): (string | Mention)[] {
  const parts: (string | Mention)[] = [];
  // 上付き・下付きの中では、かっこが `\[` と書かれている
  const text = run.includes("\\[\\[") ? unescapeScriptTagText(run) : run;
  text.split("[[]]").forEach((piece, i) => {
    if (i > 0) parts.push({ label: "", isRaw: true });
    let from = 0;
    for (const match of piece.matchAll(RAW_CITATION_RE)) {
      parts.push(piece.slice(from, match.index), { label: nameKey(match[1].replace(PASSAGE_MARK_RE, "")), isRaw: true });
      from = match.index + match[0].length;
    }
    parts.push(piece.slice(from));
  });
  return parts;
}

function inlineParts(content: unknown, names: readonly string[]): (string | Mention)[] {
  const parts: (string | Mention)[] = [];
  // 1 つの `@題` や `[[題]]` は、途中の書式や数式で分かれていることがある。続く分をつないでから切る
  let run = "";
  let isBlue = false;
  const flush = () => {
    for (const part of isBlue ? cutMentions(run, names) : cutRawCitations(run)) parts.push(part);
    run = "";
  };
  for (const item of Array.isArray(content) ? content : []) {
    if (PASSAGE_NOTES.has(item?.text)) continue;
    if (isBlueText(item) !== isBlue) {
      flush();
      isBlue = !isBlue;
    }
    const text = isBlue ? item.text : inlineContentToText([item], { scripts: true });
    // 文字が URL だけのリンクは、行き先を書かない（同じ引用が続くと、1 つのリンクに URL が 2 回並ぶ）
    const isUrlOnly = item?.type !== "link" || !item.href || !text.split(item.href).some(Boolean);
    run += isUrlOnly ? text : `[${text}](${item.href})`;
  }
  flush();
  return parts;
}

/** ページの 1 ブロックに出ている、文字と `@題` の並び。表は 1 行を 1 行にする */
export function shownPartsOf(block: any, names: readonly string[]): (string | Mention)[] {
  const { content } = block;
  if (Array.isArray(content)) return inlineParts(content, names);
  if (!Array.isArray(content?.rows)) return [mathBlockToMarkdown(String(block.props?.latex ?? ""))];
  const rows = content.rows.map((row: any) =>
    (Array.isArray(row?.cells) ? row.cells : []).map((cell: any) =>
      inlineParts(Array.isArray(cell) ? cell : cell?.content, names).map((part) =>
        typeof part === "string" ? part.replace(/\n/g, " ") : part,
      ),
    ),
  );
  const isFilled = (cells: (string | Mention)[][]) => cells.some((cell) => cell.some((part) => typeof part !== "string" || part.trim()));
  return rows.filter(isFilled).flatMap((cells: (string | Mention)[][], r: number) => [
    ...(r > 0 ? ["\n"] : []),
    ...cells.flatMap((cell, c) => [...(c > 0 ? [" | "] : []), ...cell]),
  ]);
}

/** 参考文献の 1 行（青い `@題` だけ。灰色の注記は付いてよい）の題。ほかの文があれば null */
export function referenceTitleOf(block: any): string | null {
  if (!Array.isArray(block.content)) return null;
  const items = block.content.filter((item: any) => item?.styles?.textColor !== "gray");
  const text = inlineContentToText(items).trim();
  const isTitle = text.startsWith("@") && items.every((item: any) => isBlueText(item) || !inlineContentToText([item]).trim());
  return isTitle ? nameKey(text.slice(1)) : null;
}

/**
 * 参考文献の、題の文字だけの行（比べる形）。手元に無い資料は、`@` もリンクの記録も無く、題だけが並ぶ
 * （MCP が保存した回答のページ。src/mcp/save-answer.ts）。そうでない行なら null
 */
export function plainReferenceOf(block: any): string | null {
  if (block.type !== "bulletListItem" || !Array.isArray(block.content)) return null;
  const isPlain = block.content.every((item: any) => item?.type === "text" && !isBlueText(item));
  return isPlain ? plainText(inlineContentToText(block.content)) : null;
}
