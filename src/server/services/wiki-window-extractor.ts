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
  /** 手がかりに合わせて文の番号を指し直した行 */
  repaired: number;
  /** 指し直した行に合わせて、隣の行の番号もずらした数 */
  propagated: number;
};

/** 1 行に付けるトピック・根拠の文の上限 */
const MAX_TOPICS_PER_LINE = 3;
const MAX_QUOTE_SENTENCES = 3;
/** 書いた文の上限（これを超える行は捨てる） */
const MAX_FACT_LENGTH = 2000;

export function buildWindowExtractorSystemPrompt(language: string): string {
  const name = generationLanguageName(language);
  const example = language === "ja"
    ? "3 | 12 | 結晶シリコン太陽電池の実験室での最高変換効率は 26.7% である。"
    : "3 | 12 | The highest laboratory conversion efficiency of crystalline silicon solar cells is 26.7%.";
  return `You extract knowledge from ONE section of a source document into sentences for a set of topic pages.

You are given the document title, a numbered list of topic pages (one is marked MAIN: the page about the document's subject as a whole), and the section. Source sentences are numbered; lines starting with "##" are section headings for context only and have no number.

Return plain lines and nothing else, one line per extracted fact:
<topic numbers> | <source sentence numbers> | <the fact, written in ${name}>

Example:
${example}

Rules:
- Cover every fact in the section that is worth keeping: definitions, mechanisms, numbers with units, years, names of people and organizations, causes, comparisons, limitations. Keep numbers exactly as in the source. Do not skip a fact because it looks minor.
- One fact per line. Write in ${name}; keep proper nouns, chemical formulas and units as in the source.
- Subjects: state who or what did something exactly as the source states it. Never guess. If a source sentence continues the previous one (its subject is omitted, or it says "this", "it", "they", 同年, 同社, これ, その), do NOT invent a subject: write it on the SAME line, right after the sentence it depends on, as a second sentence, and list both source numbers.
- Topic numbers: the pages where a reader would look for this fact, most specific page first. Usually 1 or 2 pages, at most 3. Use 0 only when no page fits.
- The MAIN page: ALSO add its number when the fact belongs in an overview of the document's subject: its definition, how it works in principle, its main parts and main types, the key milestones and who achieved them, the headline numbers, the main advantages, limits and uses. Details of one material, one process or one product go only to their specific page. Facts in the opening section of the document almost always belong on the MAIN page.
- Source sentence numbers: the 1 to 3 numbered source sentences that support the line. Check that the number you write is the number printed in front of that sentence.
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

/**
 * 1 行を「トピックの番号 | 文の番号 | 書いた文」に分ける。最初の 2 つの `|` で切る
 * （正規表現 1 本で読むと、崩れた行で後戻りが膨らむ）
 */
function splitFactLine(line: string): [string, string, string] | null {
  if (line.length > MAX_LINE_LENGTH) return null;
  const first = line.indexOf("|");
  const second = first < 0 ? -1 : line.indexOf("|", first + 1);
  if (second < 0) return null;
  const topics = line.slice(0, first);
  const quotes = line.slice(first + 1, second);
  const text = line.slice(second + 1).trim();
  if (!INDEX_FIELD_RE.test(topics) || !INDEX_FIELD_RE.test(quotes) || !text) return null;
  return [topics.replace(/[[\]]/g, ""), quotes.replace(/[[\]]/g, ""), text];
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

/** 文の番号のずれを直すときの手がかり（数値・英数字の語・漢字やカタカナの 2 字） */
type Anchors = { numbers: Set<string>; words: Set<string>; pairs: Set<string> };

const MAX_PAIR_ANCHORS = 200;
/** 番号のずれを探す幅（近い順） */
const SHIFTS = [1, -1, 2, -2];
/** 漢字・カタカナだけの手がかりで指し直すのに必要な数 */
const MIN_PAIR_ONLY_SCORE = 4;
/** 指し直した行から前後に、同じずれを広げる行数の上限 */
const MAX_PROPAGATE = 3;

function anchorsOf(text: string): Anchors {
  const normalized = text.normalize("NFKC");
  const pairs = new Set<string>();
  for (const [run] of normalized.matchAll(/[\p{Script=Han}\p{Script=Katakana}ー]+/gu)) {
    for (let i = 0; i + 1 < run.length && pairs.size < MAX_PAIR_ANCHORS; i++) pairs.add(run.slice(i, i + 2));
  }
  return {
    numbers: new Set(numbersIn(normalized)),
    words: new Set(normalized.match(/[A-Za-z][A-Za-z0-9]+/g) ?? []),
    pairs,
  };
}

/** 引用した文に含まれる手がかりの数。strong は数値か英数字の語があるか */
function scoreOf(fact: Anchors, quotes: number[], sources: Anchors[]): { score: number; strong: boolean } {
  const count = (key: keyof Anchors) =>
    [...fact[key]].filter((a) => quotes.some((q) => sources[q - 1][key].has(a))).length;
  const strong = count("numbers") + count("words");
  return { score: strong + count("pairs"), strong: strong > 0 };
}

/** 全部の番号を d ずらす（範囲外は落とす） */
const shiftQuotes = (quotes: number[], d: number, max: number) =>
  quotes.map((q) => q + d).filter((q) => q >= 1 && q <= max);

/** 1 行の番号を確かめる。shift は指し直すずれ（0 なら直さない）、blank は手がかりが近くに無い */
function checkShift(fact: Anchors, quotes: number[], sources: Anchors[]): { shift: number; blank: boolean } {
  const base = scoreOf(fact, quotes, sources).score;
  const near = SHIFTS.map((d) => {
    const moved = shiftQuotes(quotes, d, sources.length);
    return { d, ...(moved.length ? scoreOf(fact, moved, sources) : { score: 0, strong: false }) };
  });
  const best = Math.max(...near.map((n) => n.score));
  const top = near.filter((n) => n.score === best);
  const better = base === 0 ? best >= 1 : best >= 2 * base + 2;
  const shift = better && top.length === 1 && (top[0].strong || best >= MIN_PAIR_ONLY_SCORE) ? top[0].d : 0;
  return { shift, blank: base === 0 && best === 0 };
}

type CheckedLine = { quotes: number[]; shift: number; blank: boolean };

/**
 * 指し直した行の前後で、手がかりが無く番号が続いている行も同じだけずらす。
 * 戻りは行ごとのずれと、広げた数
 */
function propagateShifts(lines: CheckedLine[], max: number): { shifts: number[]; propagated: number } {
  const shifts = lines.map((l) => l.shift);
  let propagated = 0;
  lines.forEach((line, i) => {
    if (!line.shift) return;
    for (const step of [1, -1]) {
      for (let k = 1; k <= MAX_PROPAGATE; k++) {
        const at = i + step * k;
        const next = lines[at];
        if (!next?.blank || shifts[at]) break;
        const [before, after] = step > 0 ? [lines[at - 1], next] : [next, lines[at + 1]];
        if (after.quotes[0] - before.quotes[before.quotes.length - 1] !== 1) break;
        if (!shiftQuotes(next.quotes, line.shift, max).length) break;
        shifts[at] = line.shift;
        propagated++;
      }
    }
  });
  return { shifts, propagated };
}

export function parseWindowExtractorOutput(
  output: string,
  topicCount: number,
  sentences: string[],
): ExtractParseResult {
  const facts: ExtractedFact[] = [];
  let badLines = 0;
  let repaired = 0;
  const lines: CheckedLine[] = [];
  const sources = sentences.map(anchorsOf);
  for (const raw of output.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = splitFactLine(line);
    if (!m) { badLines++; continue; }
    const topics = parseIndexes(m[0], 0, topicCount).slice(0, MAX_TOPICS_PER_LINE);
    const quotes = parseIndexes(m[1], 1, sentences.length, true).slice(0, MAX_QUOTE_SENTENCES).sort((a, b) => a - b);
    const text = sanitizeFactText(m[2]);
    if (!topics.length || !quotes.length || !text) { badLines++; continue; }
    const checked = checkShift(anchorsOf(text), quotes, sources);
    if (checked.shift) repaired++;
    lines.push({ quotes, ...checked });
    facts.push({ topics: topics.filter((t) => t > 0), quotes: [], text });
  }
  // 引用の文は、ずれを直し終えてから番号で取り出す
  const { shifts, propagated } = propagateShifts(lines, sentences.length);
  lines.forEach((line, i) => {
    facts[i].quotes = shiftQuotes(line.quotes, shifts[i], sentences.length).map((q) => sentences[q - 1]);
  });
  return { facts, badLines, repaired, propagated };
}
