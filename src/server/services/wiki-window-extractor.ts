// 区間（窓）ごとに 1 回だけ抜き出すトピックの書き方（POST /api/wiki/extract-window）の
// プロンプトと応答のパース。LLM には「トピックの番号 | 根拠の文の番号 | 書いた文」の行だけを
// 返させ、出典の一節は番号からコードが組み立てる（LLM に書き写させない）。

import { generationLanguageName } from "../../lib/language.js";

export type ExtractTopicRef = { title: string; main?: boolean };

export type ExtractedFact = {
  /** トピックの番号（1 始まり）。空なら「合うページなし」 */
  topics: number[];
  /** 指された文（1 文につき 1 要素。資料の文のまま） */
  quotes: string[];
  text: string;
};

export type ExtractParseResult = {
  facts: ExtractedFact[];
  badLines: number;
  repaired: number;
  /** 書き出しが番号の指す文に合った行 */
  anchored: number;
  /** 書き出しに合わせて番号を指し直した行 */
  shifted: number;
  /** 書き出しに合う文が定まらず、番号のままにした行 */
  unanchored: number;
};

/** 1 行に付けるトピック・根拠の文の上限 */
const MAX_TOPICS_PER_LINE = 3;
const MAX_QUOTE_SENTENCES = 3;
/** 書いた文の上限（これを超える行は捨てる） */
const MAX_FACT_LENGTH = 2000;

export function buildWindowExtractorSystemPrompt(language: string): string {
  const name = generationLanguageName(language);
  const example = language === "ja"
    ? "3 | 12 | 実験室での最高変換 | 結晶シリコン太陽電池の実験室での最高変換効率は 26.7% である。"
    : "3 | 12 | The highest laboratory | The highest laboratory conversion efficiency of crystalline silicon solar cells is 26.7%.";
  return `You extract knowledge from ONE section of a source document into sentences for a set of topic pages.

You are given the document title, a numbered list of topic pages (one is marked MAIN: the page about the document's subject as a whole), and the section. Source sentences are numbered; lines starting with "##" are section headings for context only and have no number.

Return plain lines and nothing else, one line per extracted fact:
<topic numbers> | <source sentence numbers> | <opening words of the source sentence> | <the fact, written in ${name}>

Example:
${example}

Rules:
- Cover every fact in the section that is worth keeping: definitions, mechanisms, numbers with units, years, names of people and organizations, causes, comparisons, limitations. Keep numbers exactly as in the source. Do not skip a fact because it looks minor.
- One fact per line. Write in ${name}; keep proper nouns, chemical formulas and units as in the source.
- Subjects: state who or what did something exactly as the source states it. Never guess. If a source sentence continues the previous one (its subject is omitted, or it says "this", "it", "they", 同年, 同社, これ, その), do NOT invent a subject: write it on the SAME line, right after the sentence it depends on, as a second sentence, and list both source numbers.
- Topic numbers: the pages where a reader would look for this fact, most specific page first. Usually 1 or 2 pages, at most 3. Use 0 only when no page fits.
- The MAIN page: ALSO add its number when the fact belongs in an overview of the document's subject: its definition, how it works in principle, its main parts and main types, the key milestones and who achieved them, the headline numbers, the main advantages, limits and uses. Details of one material, one process or one product go only to their specific page. Facts in the opening section of the document almost always belong on the MAIN page.
- Source sentence numbers: the 1 to 3 numbered source sentences that support the line. Check that the number you write is the number printed in front of that sentence.
- Opening words: copy the first few words (about 3 words in English, about 8 characters in Japanese) of the first source sentence you numbered, exactly as they appear in the source. Do not translate or rephrase them.
- Use only what the section says. No outside knowledge. Do not write the source text itself.`;
}

export function buildWindowExtractorUserMessage(
  sourceTitle: string,
  topics: ExtractTopicRef[],
  shownSection: string,
  /** 資料の中の何番目の区間か（1 始まり） */
  section?: { index: number; total: number },
): string {
  const list = topics.map((t, i) => `${i + 1}: ${t.title}${t.main ? " (MAIN)" : ""}`).join("\n");
  const label = section ? `Section ${section.index} of ${section.total}` : "Section";
  return `Document: ${sourceTitle}\n\nTopic pages:\n${list}\n\n${label} (source sentences):\n${shownSection}`;
}

/** どの行の根拠にもならない文がこれだけ続いたら、その続きをもう一度読ませる */
const MIN_UNUSED_RUN = 6;
/** これより文の少ない区間では読ませ直さない */
const MIN_SENTENCES_FOR_FOLLOW_UP = 12;

/** 読ませ直すときに節の先頭に置く 1 行 */
export const FOLLOW_UP_NOTE =
  "The sentences below were not used in a first pass. Extract their facts with the same rules. If a sentence has nothing worth keeping, skip it.";

/** どの fact の根拠にもなっていない文が続く区間（文の番号の並び）を返す */
export function findUnusedRuns(sentences: string[], facts: ExtractedFact[]): number[][] {
  if (sentences.length < MIN_SENTENCES_FOR_FOLLOW_UP) return [];
  const used = new Set(facts.flatMap((f) => f.quotes));
  const runs: number[][] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length >= MIN_UNUSED_RUN) runs.push(run);
    run = [];
  };
  sentences.forEach((sentence, i) => {
    if (used.has(sentence)) close();
    else run.push(i + 1);
  });
  close();
  return runs;
}

/** 応答の 1 行の長さの上限（これを超える行は捨てる） */
const MAX_LINE_LENGTH = 4000;
/** 無害化した結果がこれより短い文は捨てる */
const MIN_FACT_LENGTH = 8;

// 書いた文は書き換えない（不等号・符号・化学式・期待値の山かっこを壊さないため）。
// 構造や出典を壊しうる文は、その行ごと採らない。HTML のタグは表示側が sup / sub 以外を
// 描かないので触らない。例外は URL を持つリンクと画像だけ。

/** リンク先が URL の形（scheme:・//・/・\\・#・www.）か。化学式の `(PF6)` などは含まない */
const URL_SHAPE_RE = /^(?:[a-z][a-z0-9+.\-]*:|\/|\\[\\/]|#|www\.)/i;
/** URL の判定で読み飛ばす文字（制御文字・タブ・空白） */
const IGNORED_IN_URL_RE = /[\u0000-\u0020\u007f-\u009f\s]/;
/** 形を見るのに使う先頭の文字数 */
const URL_HEAD_LENGTH = 64;

/** `from` から `to` の手前までがリンク先のとき、URL の形か。`<…>` の囲みは外して見る */
function isUrlTarget(text: string, from: number, to: number): boolean {
  let head = "";
  for (let i = from; i < to && head.length < URL_HEAD_LENGTH; i++) {
    if (!IGNORED_IN_URL_RE.test(text[i])) head += text[i];
  }
  return URL_SHAPE_RE.test(head.startsWith("<") ? head.slice(1) : head);
}

/** 先が URL の形の Markdown だけを扱う。リンクは文字だけ残し、画像は落とす */
function stripLinks(text: string): string {
  // 丸括弧の対応を先に 1 回で調べる
  const closing = new Map<number, number>();
  const parens: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") parens.push(i);
    else if (text[i] === ")" && parens.length) closing.set(parens.pop()!, i);
  }
  const out: string[] = [];
  const brackets: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "[") brackets.push(out.length);
    if (c === "]" && brackets.length) {
      const at = brackets.pop()!;
      const end = text[i + 1] === "(" ? closing.get(i + 1) : undefined;
      if (end !== undefined && at < out.length && isUrlTarget(text, i + 2, end)) {
        if (out[at - 1] === "!") out.length = at - 1;
        else out[at] = "";
        i = end;
        continue;
      }
    }
    out.push(c);
  }
  return out.join("");
}

/** 行頭にあると本文の構造になる記法（見出し・コードの柵・表・数式） */
const BLOCK_START_RE = /^(?:#{1,6}\s|```|~~~|\||\$\$)/;
/** 文のどこにあっても出典やコードの範囲を壊しうる記法 */
const UNSAFE_INSIDE_RE = /\[\[|\]\]|```/;

/** 書いた文を検査して返す。採らない行は null */
export function sanitizeFactText(raw: string): string | null {
  let text = raw.replace(/[\r\n]+/g, " ").trim();
  // リンクを外したことで別のリンクができることがあるので、変わらなくなるまで（回数は限る）
  for (let pass = 0; ; pass++) {
    const next = stripLinks(text).trim();
    if (next === text) break;
    if (pass >= 3) return null;
    text = next;
  }
  if (BLOCK_START_RE.test(text) || UNSAFE_INSIDE_RE.test(text)) return null;
  if (text.length < MIN_FACT_LENGTH || text.length > MAX_FACT_LENGTH) return null;
  return text;
}

/** 番号の欄に入ってよい文字 */
const INDEX_FIELD_RE = /^[\d,\s[\]、，・;；\-–—~〜～]*$/;

/** 根拠の文の書き出しの欄の長さの上限（超える欄は書き出しと見なさない） */
const MAX_OPENING_LENGTH = 120;

/** `|` の両側に空白があるか */
const isSpacedBar = (line: string, at: number) => /\s/.test(line[at - 1] ?? "") && /\s/.test(line[at + 1] ?? "");

/**
 * 1 行を「トピックの番号 | 文の番号 | 書き出し | 書いた文」に分ける（書き出しの無い 3 欄の行も受ける）。
 * `|` の位置で切る（正規表現 1 本で読むと、崩れた行で後戻りが膨らむ）
 */
function splitFactLine(line: string): { topics: string; quotes: string; opening: string; text: string } | null {
  if (line.length > MAX_LINE_LENGTH) return null;
  const first = line.indexOf("|");
  const second = first < 0 ? -1 : line.indexOf("|", first + 1);
  if (second < 0) return null;
  const topics = line.slice(0, first);
  const quotes = line.slice(first + 1, second);
  let text = line.slice(second + 1).trim();
  if (!INDEX_FIELD_RE.test(topics) || !INDEX_FIELD_RE.test(quotes)) return null;
  // 3 つ目の欄が書き出しか、書いた文の中の `|`（`|x|` など）か。区切りを空白つきで書く行では、
  // 3 つ目の区切りも空白つきのときだけ書き出しと見なす
  let opening = "";
  const third = line.indexOf("|", second + 1);
  if (third >= 0 && (!isSpacedBar(line, second) || isSpacedBar(line, third))) {
    const field = line.slice(second + 1, third).trim();
    if (field.length <= MAX_OPENING_LENGTH && !INDEX_FIELD_RE.test(field)) {
      opening = field;
      text = line.slice(third + 1).trim();
    }
  }
  if (!text) return null;
  return { topics: topics.replace(/[[\]]/g, ""), quotes: quotes.replace(/[[\]]/g, ""), opening, text };
}

/** 書き出しの照合に使う形（表記のゆれ・空白・記号を除く） */
const anchorKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
/** これより短い書き出しは使わない */
const MIN_ANCHOR_LENGTH = 3;
/** 文の先頭がこの字数そろえば合うと見なす（書き出しが短ければ全部） */
const ANCHOR_MATCH_LENGTH = 6;
/** 指された番号の近くを探す順（1 つ前の番号を書く誤りが多いので、後ろから） */
const NEAR_OFFSETS = [1, -1, 2, -2, 3, -3];

/**
 * 書き出しに合わせて根拠の文の番号（1 始まり・昇順）を確かめる。
 * heads は文ごとの照合用の形
 */
function anchorQuotes(quotes: number[], key: string, heads: string[]): { quotes: number[]; result: "anchored" | "shifted" | "unanchored" } {
  const head = key.slice(0, ANCHOR_MATCH_LENGTH);
  const matches = (n: number) => n >= 1 && n <= heads.length && heads[n - 1].startsWith(head);
  if (matches(quotes[0])) return { quotes, result: "anchored" };
  const d = NEAR_OFFSETS.find((o) => matches(quotes[0] + o));
  if (d !== undefined) {
    return { quotes: quotes.map((q) => q + d).filter((q) => q >= 1 && q <= heads.length), result: "shifted" };
  }
  const all: number[] = [];
  for (let n = 1; n <= heads.length && all.length < 2; n++) if (matches(n)) all.push(n);
  return all.length === 1 ? { quotes: all, result: "shifted" } : { quotes, result: "unanchored" };
}

const numbersIn = (s: string): string[] => s.normalize("NFKC").match(/\d{2,}(?:\.\d+)?/g) ?? [];

/**
 * 番号の列を読む。AI はカンマのほか、空白・読点・範囲（1-2）でも書くので、どれも受ける
 * （カンマだけにすると、複数のページに札が付く行ほど捨てられて、区間の一部が抜け落ちる）。
 * 線形: 数字の並びを順に拾い、あいだが範囲の記号だけなら、その範囲を埋める（幅は RANGE_MAX まで）
 */
const RANGE_MAX = 3;
const RANGE_MARKS = new Set(["-", "–", "—", "~", "〜", "～"]);
function parseIndexes(raw: string, min: number, max: number, allowRange = false): number[] {
  const values: number[] = [];
  let i = 0;
  let prev: number | null = null;
  let gap = "";
  while (i < raw.length) {
    const ch = raw[i];
    if (ch >= "0" && ch <= "9") {
      let j = i;
      while (j < raw.length && raw[j] >= "0" && raw[j] <= "9" && j - i < 9) j++;
      const n = Number(raw.slice(i, j));
      const mark = gap.trim();
      if (allowRange && prev !== null && mark.length === 1 && RANGE_MARKS.has(mark) && n > prev && n - prev < RANGE_MAX) {
        for (let k = prev + 1; k < n; k++) values.push(k);
      }
      values.push(n);
      prev = n;
      gap = "";
      i = j;
    } else {
      gap += ch;
      i++;
    }
  }
  return [...new Set(values.filter((x) => x >= min && x <= max))];
}

export function parseWindowExtractorOutput(
  output: string,
  topicCount: number,
  sentences: string[],
): ExtractParseResult {
  const facts: ExtractedFact[] = [];
  let badLines = 0;
  let repaired = 0;
  const anchors = { anchored: 0, shifted: 0, unanchored: 0 };
  const heads = sentences.map(anchorKey);
  for (const raw of output.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = splitFactLine(line);
    if (!m) { badLines++; continue; }
    const topics = parseIndexes(m.topics, 0, topicCount).slice(0, MAX_TOPICS_PER_LINE);
    let quotes = parseIndexes(m.quotes, 1, sentences.length, true).slice(0, MAX_QUOTE_SENTENCES).sort((a, b) => a - b);
    const text = sanitizeFactText(m.text);
    if (!topics.length || !quotes.length || !text) { badLines++; continue; }
    // 番号より書き出しを信じる
    const key = anchorKey(m.opening);
    const usable = key.length >= MIN_ANCHOR_LENGTH;
    if (usable) {
      const anchor = anchorQuotes(quotes, key, heads);
      quotes = anchor.quotes;
      anchors[anchor.result]++;
    }
    // 書き出しが無い・使えない行の番号のずれの修復: 文の数値が引用のどこにも無く、
    // 前後 2 文の中に全部そろう文があれば、そちらを指す
    const numbers = numbersIn(text);
    const quoted = numbersIn(quotes.map((q) => sentences[q - 1]).join(" "));
    if (!usable && numbers.length && !numbers.some((n) => quoted.includes(n))) {
      const near = [1, -1, 2, -2]
        .map((d) => quotes[0] + d)
        .find((q) => q >= 1 && q <= sentences.length && numbers.every((n) => numbersIn(sentences[q - 1]).includes(n)));
      if (near) { quotes = [near]; repaired++; }
    }
    facts.push({
      topics: topics.filter((t) => t > 0),
      quotes: quotes.map((q) => sentences[q - 1]),
      text,
    });
  }
  return { facts, badLines, repaired, ...anchors };
}
