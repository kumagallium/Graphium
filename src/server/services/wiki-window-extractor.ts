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

/** 書いた文の無害化。使えない行は null */
export function sanitizeFactText(raw: string): string | null {
  let text = raw.replace(/[\r\n]+/g, " ");
  // `[[[` のような重なりを外したあとに `[[` が残らないよう、無くなるまで繰り返す
  while (/\[\[|\]\]/.test(text)) text = text.replace(/\[\[|\]\]/g, "");
  text = text.replace(/^[\s#\-*]+/, "").trim();
  if (!text || text.length > MAX_FACT_LENGTH) return null;
  return text;
}

const LINE_RE = /^\[?([\d,\s]+)\]?\s*\|\s*\[?([\d,\s]+)\]?\s*\|\s*(.+)$/;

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
    const m = line.match(LINE_RE);
    if (!m) { badLines++; continue; }
    const topics = parseIndexes(m[1], 0, topicCount).slice(0, MAX_TOPICS_PER_LINE);
    let quotes = parseIndexes(m[2], 1, sentences.length).slice(0, MAX_QUOTE_SENTENCES).sort((a, b) => a - b);
    const text = sanitizeFactText(m[3]);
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
