// Python ブロック → Markdown（純ロジック）
//
// 動かさず、元のコードを ```python のコードフェンスで残す（出力は保存していない）。
// 文の中に ``` があっても外側の fence が自動で長くなる（Markdown の書き出し側の既定）。

import type { BlockToMarkdown, MarkdownBlock } from "../markdown-block";

export const pythonToMarkdown: BlockToMarkdown = (block, ctx) => {
  const code = typeof block.props?.code === "string" ? block.props.code : "";
  if (!code.trim()) return [...ctx.children];
  const fence: MarkdownBlock = {
    type: "codeBlock",
    props: { language: "python" },
    content: [{ type: "text", text: code, styles: {} }],
    children: [],
  };
  return [fence, ...ctx.children];
};
