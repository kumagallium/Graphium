// Python ブロック → Markdown（純ロジック）
//
// 動かさず、元のコードを ```python のコードフェンスで残す。残した実行結果（props.output）があれば、
// そのテキスト（標準出力・最後の式の値・例外）を ```text のコードフェンスでコードの直後に足す。
// 検証に通らない結果は足さない。図とパッケージの一覧は書き出さない（図は素材の参照で、Markdown には持ち出せない）。
// 文の中に ``` があっても外側の fence が自動で長くなる（Markdown の書き出し側の既定）。

import type { BlockToMarkdown, MarkdownBlock } from "../markdown-block";
import { parsePythonOutput } from "../../features/python-block/python";

function textFence(text: string): MarkdownBlock {
  return {
    type: "codeBlock",
    props: { language: "text" },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

export const pythonToMarkdown: BlockToMarkdown = (block, ctx) => {
  const code = typeof block.props?.code === "string" ? block.props.code : "";
  if (!code.trim()) return [...ctx.children];
  const fence: MarkdownBlock = {
    type: "codeBlock",
    props: { language: "python" },
    content: [{ type: "text", text: code, styles: {} }],
    children: [],
  };
  const out: MarkdownBlock[] = [fence];
  const o = parsePythonOutput(block.props?.output);
  if (o) {
    const body = [o.stdout.replace(/(?<!\n)\n+$/, ""), o.repr ? `→ ${o.repr}` : ""].filter((s) => s !== "").join("\n");
    if (body) out.push(textFence(body));
    if (o.error.trim()) out.push(textFence(o.error.replace(/(?<!\n)\n+$/, "")));
  }
  return [...out, ...ctx.children];
};
