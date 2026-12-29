// ノートの参考文献の形（本文は [1]、末尾に「[1] 題」の一覧）。MCP の書き込みと、エディタの見せ方の両方が使う。
//
// 番号は飾りでなく文字として保存する。書き出し・コピー・共有・外の AI が読む本文でも同じ形になり、
// 一覧の行にも番号を書いておくので、行を 1 つ消しても残りの番号と本文がずれない。

/** 参考文献の節とみなす見出し（ノートに書く見出しは REFERENCES_HEADING） */
const HEADINGS = new Set(["references", "参考文献", "引用文献", "出典", "참고문헌"]);
export const REFERENCES_HEADING = "References";

export function isReferencesHeading(text: string): boolean {
  return HEADINGS.has(text.trim().toLowerCase());
}

/** 一覧の行の頭の番号（「[3] 題」の 3）。番号の無い行は null */
export function referenceRowNumber(text: string): number | null {
  const m = /^\s*\[(\d{1,3})\]/.exec(text);
  return m ? Number(m[1]) : null;
}

type AnyBlock = Record<string, any>;

/** ブロックの中身の文字（リンクの中の文字も） */
export function inlineTextOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c: any) => (c?.type === "link" ? inlineTextOf(c.content) : typeof c?.text === "string" ? c.text : "")).join("");
}

/** 参考文献の節（最後のもの）。heading は見出しの位置、end は節の次のブロックの位置 */
export function findReferenceSection(blocks: readonly unknown[]): { heading: number; end: number } | null {
  const list = blocks as readonly AnyBlock[];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.type !== "heading" || !isReferencesHeading(inlineTextOf(list[i].content))) continue;
    const level = Number(list[i].props?.level) || 1;
    let end = i + 1;
    while (end < list.length && !(list[end]?.type === "heading" && (Number(list[end].props?.level) || 1) <= level)) end += 1;
    return { heading: i, end };
  }
  return null;
}

/** ブロック（表のセルと下の段を含む）の文に出てくる [n] の番号。コードの中は数えない */
export function citedNumbers(block: unknown, out: Set<number> = new Set()): Set<number> {
  if (Array.isArray(block)) {
    for (const item of block) citedNumbers(item, out);
    return out;
  }
  if (!block || typeof block !== "object") return out;
  const b = block as AnyBlock;
  if (b.type === "text" && typeof b.text === "string" && !b.styles?.code) {
    for (const m of b.text.matchAll(/\[(\d{1,3})\]/g)) out.add(Number(m[1]));
  }
  for (const key of ["content", "rows", "cells", "children"]) citedNumbers(b[key], out);
  return out;
}
