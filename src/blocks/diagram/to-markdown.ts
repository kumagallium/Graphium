// 図ブロック → Markdown（純ロジック）
//
// 図の中身は「見た目」ではなく文なので、描画結果ではなく Mermaid の文を残す。
// ```mermaid のコードフェンスにしておけば GitHub などでもそのまま図になる。
// 文の中に ``` があっても外側の fence が自動で長くなる（Markdown の書き出し側の既定）。

import type { BlockToMarkdown, MarkdownBlock } from "../markdown-block";

export const diagramToMarkdown: BlockToMarkdown = (block, ctx) => {
  const source = String(block.props?.source ?? "");
  if (!source.trim()) return [...ctx.children];
  const code: MarkdownBlock = {
    type: "codeBlock",
    props: { language: "mermaid" },
    content: [{ type: "text", text: source, styles: {} }],
    children: [],
  };
  return [code, ...ctx.children];
};
