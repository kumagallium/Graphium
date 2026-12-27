// ブロックの種類を、利用者に見せる名前にする（内部の名前 "paragraph" などを画面に出さないため）

export const NAMED_BLOCK_KINDS = [
  "paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem", "quote", "codeBlock",
  "divider", "pageBreak", "table", "image", "video", "audio", "file", "pdf", "bookmark", "calc", "callout", "chart",
  "dataTable", "diagram", "htmlPreview", "ink", "math", "mcpApp", "meetingTranscript", "python", "sharedCitation", "step",
] as const;

const NAMED: ReadonlySet<string> = new Set(NAMED_BLOCK_KINDS);

/** 名前の文言の鍵。知らない種類は「ブロック」 */
export function blockKindNameKey(type: string): string {
  return `blockKind.${NAMED.has(type) ? type : "other"}`;
}
