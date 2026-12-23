// 資料の区間を「番号つきの文」と「見出し」に分ける純関数。
// トピック段の抜き出し（extract-window）で、LLM には番号だけを返させ、
// 出典の一節は番号からコードが組み立てるために使う（LLM に書き写させない）。

export type SourceSentence = { text: string; heading: boolean };

/** `== 見出し ==`（百科事典型）の行 */
const WIKI_HEADING_RE = /^=+\s*.+?\s*=+$/;
/** Markdown の `#` 見出し行 */
const MARKDOWN_HEADING_RE = /^#{1,6}\s+\S/;
/** 文の区切り: 。．！？ の直後／欧文の . ! ? のあとに大文字・数字・括弧・引用符が続く空白 */
const SENTENCE_SPLIT_RE = /(?<=[。．！？])|(?<=[.!?])\s+(?=[A-Z0-9"“(\[])/;
/** これより短い切れ端は前の文につなぐ */
const MIN_SENTENCE_LENGTH = 20;

/** 区間の文字を、文と見出しの並びに分ける */
export function splitSourceSentences(text: string): SourceSentence[] {
  const out: SourceSentence[] = [];
  for (const para of text.split("\n")) {
    const p = para.trim();
    if (!p) continue;
    if (WIKI_HEADING_RE.test(p)) {
      out.push({ text: p.replace(/^=+\s*|\s*=+$/g, ""), heading: true });
      continue;
    }
    if (MARKDOWN_HEADING_RE.test(p)) {
      out.push({ text: p.replace(/^#+\s*/, ""), heading: true });
      continue;
    }
    for (const s of p.split(SENTENCE_SPLIT_RE)) {
      const x = s.trim();
      if (!x) continue;
      const last = out[out.length - 1];
      if (last && !last.heading && x.length < MIN_SENTENCE_LENGTH) last.text += ` ${x}`;
      else out.push({ text: x, heading: false });
    }
  }
  return out;
}

/** LLM に見せる形にする。見出しは `## …`（番号なし）、文は `1: …`。sentences は番号順の文 */
export function renderNumberedSection(items: SourceSentence[]): { shown: string; sentences: string[] } {
  const sentences: string[] = [];
  const shown = items
    .map((item) => {
      if (item.heading) return `## ${item.text}`;
      sentences.push(item.text);
      return `${sentences.length}: ${item.text}`;
    })
    .join("\n");
  return { shown, sentences };
}
