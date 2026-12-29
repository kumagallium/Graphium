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
