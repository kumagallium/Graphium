// 資料の区間を「番号つきの文」と「見出し」に分ける純関数。
// トピック段の抜き出し（extract-window）で、LLM には番号だけを返させ、
// 出典の一節は番号からコードが組み立てるために使う（LLM に書き写させない）。

export type SourceSentence = {
  text: string;
  heading: boolean;
  /** 区間の先頭にある文の途中からの切れ端（番号を振らない） */
  partial?: boolean;
};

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

/** 先頭の 1 切れ（最初の行の最初の文）が text の何文字目で終わるか */
export function firstPieceEnd(text: string): number {
  let start = 0;
  while (start < text.length && text[start].trim() === "") start++;
  const newline = text.indexOf("\n", start);
  const line = text.slice(start, newline < 0 ? text.length : newline);
  return start + line.split(SENTENCE_SPLIT_RE, 1)[0].trimEnd().length;
}

/**
 * 区間の文字を、文と見出しの並びに分ける。leadingPartial のとき、先頭の 1 切れは partial にし、
 * 後ろの短い文をつながない（つなぐと、その文まで番号が無くなる）
 */
export function splitSourceSentences(text: string, options: { leadingPartial?: boolean } = {}): SourceSentence[] {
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
      if (last && !last.heading && !last.partial && x.length < MIN_SENTENCE_LENGTH) last.text += ` ${x}`;
      else out.push({ text: x, heading: false, ...(options.leadingPartial && out.length === 0 ? { partial: true } : {}) });
    }
  }
  return out;
}

/**
 * LLM に見せる形にする。見出しは `## …`（番号なし）、文は `1: …`、先頭の切れ端は `(…) …`（番号なし）。sentences は番号順の文。
 * only を渡すと、その番号の文（と直前・途中の見出し）だけを元の番号のまま見せる
 */
export function renderNumberedSection(
  items: SourceSentence[],
  options: { only?: ReadonlySet<number> } = {},
): { shown: string; sentences: string[] } {
  const { only } = options;
  const sentences: string[] = [];
  const lines: string[] = [];
  let heading: string | null = null;
  for (const item of items) {
    if (item.heading) {
      heading = `## ${item.text}`;
      if (!only) lines.push(heading);
      continue;
    }
    if (item.partial) {
      if (!only) lines.push(`(…) ${item.text}`);
      continue;
    }
    sentences.push(item.text);
    if (only) {
      if (!only.has(sentences.length)) continue;
      if (heading) lines.push(heading);
      heading = null;
    }
    lines.push(`${sentences.length}: ${item.text}`);
  }
  return { shown: lines.join("\n"), sentences };
}
