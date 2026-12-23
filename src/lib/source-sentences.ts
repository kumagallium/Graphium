// 資料の区間を「番号つきの文」と「見出し」に分ける純関数。
// トピック段の抜き出し（extract-window）で、LLM には番号だけを返させ、
// 出典の一節は番号からコードが組み立てるために使う（LLM に書き写させない）。

export type SourceSentence = { text: string; heading: boolean };

/** 文の区切り: 。．！？ の直後／欧文の . ! ? のあとに大文字・数字・括弧・引用符が続く空白 */
const SENTENCE_SPLIT_RE = /(?<=[。．！？])|(?<=[.!?])\s+(?=[A-Z0-9"“(\[])/;
/** これより短い切れ端は前の文につなぐ */
const MIN_SENTENCE_LENGTH = 20;

/**
 * 見出しの行なら中身を返す（記号だけの行は空文字）。見出しでなければ null。
 * 正規表現の後戻りで長い行が止まらないように、記号を数えて切る
 */
function headingText(line: string): string | null {
  // `== 見出し ==`（百科事典型）
  if (line.startsWith("=") && line.endsWith("=")) {
    let start = 0;
    while (line[start] === "=") start++;
    let end = line.length;
    while (end > start && line[end - 1] === "=") end--;
    return line.slice(start, end).trim();
  }
  // Markdown の `#` 見出し
  let level = 0;
  while (line[level] === "#") level++;
  if (level < 1 || level > 6 || (line[level] ?? "").trim() !== "") return null;
  const text = line.slice(level).trim();
  return text || null;
}

/** 区間の文字を、文と見出しの並びに分ける */
export function splitSourceSentences(text: string): SourceSentence[] {
  const out: SourceSentence[] = [];
  for (const para of text.split("\n")) {
    const p = para.trim();
    if (!p) continue;
    const heading = headingText(p);
    if (heading !== null) {
      if (heading) out.push({ text: heading, heading: true });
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
