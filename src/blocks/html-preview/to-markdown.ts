// HTML の画面ブロック → Markdown（純ロジック）
//
// 動く画面ではなく、その元の HTML を ```html のコードフェンスで残す（実行はしない）。
// 文の中に ``` があっても外側の fence が自動で長くなる（Markdown の書き出し側の既定）。

import type { BlockToMarkdown, MarkdownBlock } from "../markdown-block";

export const htmlPreviewToMarkdown: BlockToMarkdown = (block, ctx) => {
  const source = String(block.props?.source ?? "");
  if (!source.trim()) return [...ctx.children];
  const code: MarkdownBlock = {
    type: "codeBlock",
    props: { language: "html" },
    content: [{ type: "text", text: source, styles: {} }],
    children: [],
  };
  return [code, ...ctx.children];
};
