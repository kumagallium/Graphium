// shared:// 引用カード → Markdown（純ロジック）
//
// shared:// URI はローカルアプリの外では解決できないため、リンクにはせず
// タイトル・種別・作者と ID を書誌情報風のテキスト 1 行として残す。

import { textParagraph, type BlockToMarkdown } from "../markdown-block";
import { safeText } from "./props";

export const sharedCitationToMarkdown: BlockToMarkdown = (block, ctx) => {
  const props = block.props ?? {};
  const title = safeText(props.cachedTitle) || "(untitled)";
  const meta = [props.entryType, props.cachedAuthor]
    .map((v) => safeText(v).trim())
    .filter(Boolean)
    .join(", ");
  const sharedId = safeText(props.sharedId);
  const idPart = sharedId ? ` — shared://${sharedId}` : "";
  return [textParagraph(`📎 ${title}${meta ? ` (${meta})` : ""}${idPart}`, {}, ctx.children)];
};
