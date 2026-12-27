// 他人が中身を決めたノートを手元に写すときの関所。
// - 全ページの mcpApp へ「開くまで読み込まない」印を付ける
// - 会話（chats）の MCP の画面は押すまで待つ仕組みが無いので、外して会話の文だけを残す
// - 回答の引用の控え（citations）は、開く先がこの端末に無く、「AI に渡した文」も確かめられないので外す
// - この端末の素材・ノートを id で指す参照は、利用者自身のノートにあるものだけを残す
//   （blocks/foreign-refs.ts。refs を省くと、id で指す参照はすべて外れる）

import { dropLocalRefsFromDocument, type LocalRefPolicy } from "../blocks/foreign-refs";
import { gateForeignPanels } from "../blocks/mcp-app/foreign-gate";
import type { GraphiumDocument } from "./document-types";

export function gateForeignDocument(doc: GraphiumDocument, refs?: LocalRefPolicy): GraphiumDocument {
  const out = dropLocalRefsFromDocument(doc, refs);
  if (Array.isArray(out.pages)) {
    out.pages = out.pages.map((page) =>
      Array.isArray(page?.blocks) ? { ...page, blocks: gateForeignPanels(page.blocks) } : page,
    );
  }
  if (Array.isArray(out.chats)) {
    out.chats = out.chats.map((chat) =>
      Array.isArray(chat?.messages)
        ? {
            ...chat,
            messages: chat.messages.map((m) => {
              if (!m || typeof m !== "object" || !("appPanels" in m || "citations" in m)) return m;
              const { appPanels: _panels, citations: _citations, ...rest } = m;
              return rest;
            }),
          }
        : chat,
    );
  }
  return out;
}
