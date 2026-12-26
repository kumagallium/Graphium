// Python ブロック → Markdown（純ロジック）
//
// 動かさず、元のコードを ```python のコードフェンスで残す。残した実行結果（props.output）があれば、
// そのテキスト（標準出力・最後の式の値・例外）を ```text のコードフェンスでコードの直後に足す。
// キャプションがあれば、最後に段落で足す。検証に通らない結果は足さない。図とパッケージの一覧は書き出さない（図は素材の参照で、Markdown には持ち出せない）。
// 文の中に ``` があっても外側の fence が自動で長くなる（Markdown の書き出し側の既定）。

import type { BlockToMarkdown, MarkdownBlock } from "../markdown-block";
import { parsePythonOutput } from "../../features/python-block/python";
import { pythonCaptionOf } from "./caption";

function textFence(text: string): MarkdownBlock {
  return {
    type: "codeBlock",
    props: { language: "text" },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

/**
 * 書き出す文字（コードと、残した実行結果のテキスト）。コードが空なら null。
 * Markdown の書き出しと、ほかのアプリへ貼る形（view.tsx の toExternalHTML）が同じ文字を使う
 */
export function pythonExportTexts(
  props: { code?: unknown; output?: unknown } | null | undefined,
): { code: string; outputs: string[] } | null {
  const code = typeof props?.code === "string" ? props.code : "";
  if (!code.trim()) return null;
  const outputs: string[] = [];
  const o = parsePythonOutput(props?.output);
  if (o) {
    const body = [o.stdout.replace(/(?<!\n)\n+$/, ""), o.repr ? `→ ${o.repr}` : ""].filter((s) => s !== "").join("\n");
    if (body) outputs.push(body);
    if (o.error.trim()) outputs.push(o.error.replace(/(?<!\n)\n+$/, ""));
  }
  return { code, outputs };
}

export const pythonToMarkdown: BlockToMarkdown = (block, ctx) => {
  const parts = pythonExportTexts(block.props);
  const text = pythonCaptionOf(block.props).trim();
  const caption: MarkdownBlock[] = text
    ? [{ type: "paragraph", content: [{ type: "text", text, styles: {} }], children: [] }]
    : [];
  // コードを消しても、画面に見えているキャプションは落とさない
  if (!parts) return [...caption, ...ctx.children];
  const fence: MarkdownBlock = {
    type: "codeBlock",
    props: { language: "python" },
    content: [{ type: "text", text: parts.code, styles: {} }],
    children: [],
  };
  return [fence, ...parts.outputs.map(textFence), ...caption, ...ctx.children];
};
