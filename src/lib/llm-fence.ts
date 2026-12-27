// LLM の出力などから ``` の囲みの中身を取り出す。
//
// 以前の正規表現（/```(?:json)?\s*\n?([\s\S]*?)\n?```/ など）は `\s*` と `\n?` と中身の
// 繰り返しが同じ文字に重なり、閉じの無い ``` に改行が続くと時間が 2 乗・3 乗で伸びた。
// ここでは indexOf で前から 1 回だけ読む（結果は元の正規表現と同じ）。
// 返り値は match の結果と同じく [1] が中身。

export type FenceMatch = readonly [string, string] | null;

const SPACE_RE = /\s/;

function skipSpaces(text: string, from: number, end: number): number {
  let p = from;
  while (p < end && SPACE_RE.test(text[p])) p++;
  return p;
}

const dropLastNewline = (body: string) => (body.endsWith("\n") ? body.slice(0, -1) : body);

/** 文のどこかにある最初の囲み（言語名は json だけを読み飛ばす） */
export function matchCodeFence(text: string): FenceMatch {
  const open = text.indexOf("```");
  if (open < 0) return null;
  let p = open + 3;
  if (text.startsWith("json", p)) p += 4;
  p = skipSpaces(text, p, text.length);
  const close = text.indexOf("```", p);
  if (close < 0) return null;
  return [text.slice(open, close + 3), dropLastNewline(text.slice(p, close))];
}

/** 文の全体が 1 つの囲みのときだけ、その中身 */
export function matchWholeCodeFence(text: string, options: { ignoreCase?: boolean } = {}): FenceMatch {
  if (text.length < 6 || !text.startsWith("```") || !text.endsWith("```")) return null;
  const end = text.length - 3;
  let p = 3;
  const lang = text.slice(p, p + 4);
  if (p + 4 <= end && (options.ignoreCase ? lang.toLowerCase() : lang) === "json") p += 4;
  p = skipSpaces(text, p, end);
  return [text, dropLastNewline(text.slice(p, end))];
}

/** 文の全体が 1 つの囲みで、開きの行に任意の言語名があるときの中身（開きの後に改行が要る） */
export function matchWholeLangFence(text: string): FenceMatch {
  if (text.length < 7 || !text.startsWith("```") || !text.endsWith("```")) return null;
  const end = text.length - 3;
  let p = 3;
  while (p < end && /[\w-]/.test(text[p])) p++;
  const bodyStart = skipSpaces(text, p, end);
  const newline = text.lastIndexOf("\n", bodyStart - 1);
  if (newline < p) return null;
  return [text, dropLastNewline(text.slice(newline + 1, end))];
}
