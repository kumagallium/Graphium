// 開いていないノートの末尾に、メモの引用ブロックを足す（素材の一覧から「ノートに引用」）。
//
// エディタを通さずに文書を直接書き換えるので、本文と紐づけ（ページの memoQuotes）の両方を
// ここで足す。版の競合の確認と保存は呼び出し側（note-app）が行う。

import type { GraphiumDocument } from "../../lib/document-types";
import type { CaptureEntry } from "../mobile-capture/capture-store";
import { buildMemoInsertBlock } from "../mobile-capture/memo-insert";
import { buildMemoQuoteRef } from "./memo-quote";

function isEmptyParagraph(block: any): boolean {
  return block?.type === "paragraph" && (!Array.isArray(block.content) || block.content.length === 0) && !block.children?.length;
}

/**
 * 引用を足した新しい doc を返す（元は変えない）。最後の行が空の段落なら、その手前に入れる。
 * メモが空・ページが無いときは null
 */
export function appendMemoQuoteToDoc(
  doc: GraphiumDocument,
  entry: CaptureEntry,
  newBlockId: string = crypto.randomUUID(),
): GraphiumDocument | null {
  const built = buildMemoInsertBlock(entry);
  const [first, ...rest] = doc.pages ?? [];
  if (!built || !first) return null;
  const block = {
    id: newBlockId,
    type: built.type,
    props: { textColor: "default", backgroundColor: "default" },
    content: built.content,
    children: [],
  };
  const blocks = [...(first.blocks ?? [])];
  const at = blocks.length > 0 && isEmptyParagraph(blocks[blocks.length - 1]) ? blocks.length - 1 : blocks.length;
  blocks.splice(at, 0, block as any);
  return {
    ...doc,
    modifiedAt: new Date().toISOString(),
    pages: [
      { ...first, blocks, memoQuotes: { ...(first.memoQuotes ?? {}), [newBlockId]: buildMemoQuoteRef(entry) } },
      ...rest,
    ],
  };
}
