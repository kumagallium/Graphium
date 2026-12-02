// MCP Apps のパネルのブロック → Markdown（純ロジック）
//
// パネルは動く絵なので Markdown には持ち込めない。「どの道具を何の入力で呼んだか」を残す:
//   **`tool`**（`server`）の 1 行 ＋ 入力の JSON コードブロック ＋ 静止画があれば画像。
// 名前は他人のノートから来うるので、改行・見えない文字を除き、コード書式で書く
// （見出しや画像リンクとして解釈されない。中のバッククォートは除く）。
// 静止画の URL は保存先ごとに形が違うので、この層では解決できない。アプリが起動時に
// 解決器を登録する（未登録のヘッドレス変換では画像を出さない）。画像の素材だけを出す。

import { codeBlock, type BlockToMarkdown, type MarkdownBlock } from "../markdown-block";
import { oneLineText } from "../../features/mcp-apps/panel-message";

let snapshotUrlResolver: ((fileId: string) => string | undefined) | null = null;

/** 素材の id → 画像の URL の解決器を登録する（view.tsx がアプリ側の登録を受け持つ。画像の素材だけ URL を返す） */
export function setMcpAppSnapshotUrlResolver(fn: ((fileId: string) => string | undefined) | null): void {
  snapshotUrlResolver = fn;
}

/** 名前 1 つをコード書式の 1 語にする（空なら ""） */
function codeSpan(value: unknown): string {
  const name = oneLineText(value, 120).replace(/`/g, "");
  return name ? `\`${name}\`` : "";
}

/** 画像の代替文字に使える形（リンク・画像の記号を除く） */
function altText(value: string): string {
  return value.replace(/[`\[\]()<>!*_\\]/g, "");
}

export const mcpAppToMarkdown: BlockToMarkdown = (block, ctx) => {
  const props = block.props ?? {};
  const tool = codeSpan(props.tool);
  const server = codeSpan(props.server);
  if (!tool && !server) return [...ctx.children];

  // 行全体を 1 つの text にし、コード書式は文字として書く（標準ブロックの text に code スタイルを付ける）
  const content: MarkdownBlock[] = [];
  const push = (text: string, code = false, bold = false) => {
    if (text) content.push({ type: "text", text, styles: { ...(code ? { code: true } : {}), ...(bold ? { bold: true } : {}) } });
  };
  const toolName = tool.slice(1, -1);
  const serverName = server.slice(1, -1);
  push(toolName, true, false);
  if (serverName) {
    push("（");
    push(serverName, true);
    push("）");
  }
  const out: MarkdownBlock[] = [{ type: "paragraph", props: {}, content, children: [] }];

  // 入力は読める形に整えて JSON のコードブロックへ（壊れていれば元の文字列のまま。制御文字は除く）
  const rawInput = String(props.input ?? "").trim();
  if (rawInput && rawInput !== "{}") {
    let pretty = rawInput;
    try {
      pretty = JSON.stringify(JSON.parse(rawInput), null, 2);
    } catch {
      // 壊れた値はそのまま出す
    }
    out.push(codeBlock(pretty.replace(/```/g, "'''")));
  }

  const fileId = String(props.snapshotFileId ?? "").trim();
  const url = fileId ? snapshotUrlResolver?.(fileId) : undefined;
  if (url) {
    out.push({
      type: "image",
      props: { url, caption: altText([toolName, serverName].filter(Boolean).join(" ")) },
      children: [],
    });
  }

  out.push(...ctx.children);
  return out;
};
