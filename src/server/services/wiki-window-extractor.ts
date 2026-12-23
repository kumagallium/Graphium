// 区間（窓）ごとに 1 回だけ抜き出すトピックの書き方（POST /api/wiki/extract-window）の
// プロンプトと応答のパース。LLM には「トピックの番号 | 根拠の文の番号 | 書いた文」の行だけを
// 返させ、出典の一節は番号からコードが組み立てる（LLM に書き写させない）。

import { generationLanguageName } from "../../lib/language.js";
import { stripMarkupPairs } from "../../lib/safe-text.js";

export type ExtractTopicRef = { title: string; main?: boolean };

export type ExtractedFact = {
  /** トピックの番号（1 始まり）。空なら「合うページなし」 */
  topics: number[];
  /** 指された文（1 文につき 1 要素。資料の文のまま） */
  quotes: string[];
  text: string;
};

export type ExtractParseResult = { facts: ExtractedFact[]; badLines: number; repaired: number };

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

/** 応答の 1 行の長さの上限（これを超える行は捨てる） */
const MAX_LINE_LENGTH = 4000;
/** 無害化した結果がこれより短い文は捨てる */
const MIN_FACT_LENGTH = 8;

// 無害化は「消す」より「形が危ないものだけを狙う」。不等号・符号・化学式・期待値の山かっこ
// のような科学の文は 1 文字も変えない。

/** 落とす対象の実在する HTML タグ名 */
const HTML_TAGS = new Set((
  "a img script style iframe object embed svg math link meta base form input button textarea select " +
  "video audio source track div span p br hr b i u s em strong mark small big font center table thead " +
  "tbody tr td th ul ol li dl dt dd h1 h2 h3 h4 h5 h6 pre code blockquote details summary template slot " +
  "body html head title noscript canvas picture map area frame frameset applet marquee bgsound xml sup sub"
).split(" "));
/** 残してよいタグ（属性なしの上付き・下付き。外すと 10<sup>5</sup> が 105 になる） */
const KEPT_TAG_RE = /<\/?su[pb]>/iy;
const TAG_NAME_RE = /<\/?([A-Za-z][A-Za-z0-9]*)/y;
const isTagSeparator = (c: string | undefined) => c !== undefined && (c === "/" || c.trim() === "");

/**
 * `<` の位置 at がタグの始まりか。名前の直後が `>` か、区切りのあとが `>` か属性（値つき）のとき。
 * `a<b かつ c>d` のような比較は、値つきの属性が無いので残る
 */
function isTagAt(text: string, at: number): boolean {
  TAG_NAME_RE.lastIndex = at;
  const m = TAG_NAME_RE.exec(text);
  if (!m || !HTML_TAGS.has(m[1].toLowerCase())) return false;
  let i = TAG_NAME_RE.lastIndex;
  if (text[i] === ">") return true;
  if (!isTagSeparator(text[i])) return false;
  while (isTagSeparator(text[i])) i++;
  if (text[i] === ">") return true;
  while (/[A-Za-z0-9_:.\-]/.test(text[i] ?? "") || isTagSeparator(text[i])) i++;
  return text[i] === "=";
}

/** HTML のタグ・コメント・宣言を落とす（閉じが無ければ行末まで） */
function stripTags(text: string): string {
  let out = "";
  let from = 0;
  for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at + 1)) {
    if (at < from) continue;
    let close: string;
    if (text.startsWith("<!--", at)) close = "-->";
    else if (text.startsWith("<?", at) || text.slice(at, at + 9).toUpperCase() === "<!DOCTYPE") close = ">";
    else {
      KEPT_TAG_RE.lastIndex = at;
      if (KEPT_TAG_RE.test(text) || !isTagAt(text, at)) continue;
      close = ">";
    }
    const end = text.indexOf(close, at + 2);
    out += text.slice(from, at);
    from = end < 0 ? text.length : end + close.length;
  }
  return out + text.slice(from);
}

/** リンク先が URL の形（scheme:・//・/・#・www.）か。化学式の `(PF6)` などは含まない */
const URL_TARGET_RE = /\s*(?:[a-z][a-z0-9+.\-]*:|\/|#|www\.)/iy;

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
      URL_TARGET_RE.lastIndex = i + 2;
      if (end !== undefined && at < out.length && URL_TARGET_RE.test(text)) {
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

/** 箇条書きの印（数字や符号が続くときは残す） */
const BULLET_RE = /[-*+]\s+(?![\s\d+\-−±.])/y;
const HEADING_MARK_RE = /#{1,6}(?=\s)/y;

/** 行頭の見出し・コードの柵・表・数式・箇条書きの印を落とす（不等号や符号は落とさない） */
function stripLeadingMarks(text: string): string {
  let i = 0;
  for (;;) {
    const c = text[i] ?? "";
    HEADING_MARK_RE.lastIndex = i;
    BULLET_RE.lastIndex = i;
    if (c && c.trim() === "") i++;
    else if (HEADING_MARK_RE.test(text)) i = HEADING_MARK_RE.lastIndex;
    else if (text.startsWith("```", i) || text.startsWith("~~~", i)) i += 3;
    else if (text.startsWith("$$", i)) i += 2;
    else if (c === "|") i++;
    else if (BULLET_RE.test(text)) i = BULLET_RE.lastIndex;
    else break;
  }
  return text.slice(i).trim();
}

/** 書いた文の無害化。使えない行は null */
export function sanitizeFactText(raw: string): string | null {
  let text = raw.replace(/[\r\n]+/g, " ");
  // 外したことで別の記法ができることがあるので、変わらなくなるまで（回数は限る）
  for (let pass = 0; ; pass++) {
    const next = stripLeadingMarks(stripMarkupPairs(stripLinks(stripTags(text))));
    if (next === text) break;
    if (pass >= 3) return null;
    text = next;
  }
  if (text.length < MIN_FACT_LENGTH || text.length > MAX_FACT_LENGTH) return null;
  return text;
}

/** 番号の欄に入ってよい文字 */
const INDEX_FIELD_RE = /^[\d,\s[\]]*$/;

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

function parseIndexes(raw: string, min: number, max: number): number[] {
  const values = raw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map(Number)
    .filter((x) => Number.isInteger(x) && x >= min && x <= max);
  return [...new Set(values)];
}

export function parseWindowExtractorOutput(
  output: string,
  topicCount: number,
  sentences: string[],
): ExtractParseResult {
  const facts: ExtractedFact[] = [];
  let badLines = 0;
  let repaired = 0;
  for (const raw of output.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = splitFactLine(line);
    if (!m) { badLines++; continue; }
    const topics = parseIndexes(m[0], 0, topicCount).slice(0, MAX_TOPICS_PER_LINE);
    let quotes = parseIndexes(m[1], 1, sentences.length).slice(0, MAX_QUOTE_SENTENCES).sort((a, b) => a - b);
    const text = sanitizeFactText(m[2]);
    if (!topics.length || !quotes.length || !text) { badLines++; continue; }
    // 番号のずれの修復: 文の数値が引用のどこにも無く、前後 2 文の中に全部そろう文があれば、そちらを指す
    const numbers = numbersIn(text);
    const quoted = numbersIn(quotes.map((q) => sentences[q - 1]).join(" "));
    if (numbers.length && !numbers.some((n) => quoted.includes(n))) {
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
  return { facts, badLines, repaired };
}
