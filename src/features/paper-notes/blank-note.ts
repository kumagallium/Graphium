// ノートが白紙かどうかの判定（紙の写真の取り込みで、読み方を聞くかどうかを決めるのに使う）

/** 文字が無く、リンクやメンションなど文字以外の要素もない content か */
function isEmptyContent(content: unknown): boolean {
  if (content === undefined || content === null) return true;
  if (typeof content === "string") return content.trim() === "";
  if (!Array.isArray(content)) return false;
  return content.every((c: any) => c?.type === "text" && typeof c.text === "string" && c.text.trim() === "");
}

/**
 * 白紙のノートか。最上位のブロックが 0 個、または全部が「中身が空で子も無い paragraph」
 */
export function isBlankDocument(blocks: readonly any[] | null | undefined): boolean {
  if (!blocks || blocks.length === 0) return true;
  return blocks.every(
    (b) => b?.type === "paragraph" && isEmptyContent(b.content) && (!Array.isArray(b.children) || b.children.length === 0),
  );
}
