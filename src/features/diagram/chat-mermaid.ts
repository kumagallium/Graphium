// チャットの回答に出てくる Mermaid のコードブロックの扱い（純ロジック）
//
// 図にするのは、アシスタントの回答の Markdown のコードブロックで、言語が mermaid のものだけ。
// ユーザーの発言は Markdown として描かない（文字のまま）ので、ここには来ない。

import { parseClosedHeadingLine } from "../../lib/markdown-heading-line";
import { Children, isValidElement, type ReactNode } from "react";

/** コードブロックの className（language-xxx）が mermaid か */
export function isMermaidClassName(className: unknown): boolean {
  if (typeof className !== "string") return false;
  return className.split(/\s+/).includes("language-mermaid");
}

/** ReactNode から文字だけを集める */
function textOf(node: ReactNode): string {
  let out = "";
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") out += String(child);
    else if (isValidElement(child)) out += textOf((child.props as { children?: ReactNode }).children);
  });
  return out;
}

/**
 * <pre> の子（react-markdown が作る <code className="language-xxx">）が mermaid なら、その文を返す。
 * mermaid でなければ null（ほかの言語・言語なしは図にしない）。
 */
export function mermaidSourceFromPreChildren(children: ReactNode): string | null {
  const arr = Children.toArray(children);
  if (arr.length !== 1) return null;
  const only = arr[0];
  if (!isValidElement(only)) return null;
  const props = only.props as { className?: unknown; children?: ReactNode };
  if (!isMermaidClassName(props.className)) return null;
  return textOf(props.children).replace(/\n$/, "");
}

/** 回答の最初の見出し（コードブロックの中は見ない）。無ければ null。ノートに残すときの題に使う */
export function firstHeadingOf(markdown: string): string | null {
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = parseClosedHeadingLine(line);
    if (m) {
      const text = m.text.replace(/[*_`[\]]/g, "").trim();
      if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
    }
  }
  return null;
}
