// 書いた手書きを、標準の画像ブロックとしてノートに入れる
//
// 入れる場所は、スラッシュメニューを押したときにカーソルがあったブロックのすぐ下。
// そのブロックがスラッシュだけ（空）なら、置き換える。ブロックが見つからなければ末尾。

/** 画像ブロックの表示幅の上限と下限（px）。小さな走り書きが極端に小さく・大きくならないように */
const MAX_PREVIEW_WIDTH = 720;
const MIN_PREVIEW_WIDTH = 160;

export function inkPreviewWidth(cssWidth: number): number {
  if (!Number.isFinite(cssWidth) || cssWidth <= 0) return MAX_PREVIEW_WIDTH;
  return Math.round(Math.min(MAX_PREVIEW_WIDTH, Math.max(MIN_PREVIEW_WIDTH, cssWidth)));
}

/** スラッシュだけ（または空）の段落か */
export function isSlashOnlyBlock(block: any): boolean {
  if (!block || block.type !== "paragraph") return false;
  const content = block.content;
  return (
    Array.isArray(content) &&
    content.length <= 1 &&
    (!content[0] || (content[0].type === "text" && String(content[0].text ?? "").replace("/", "").trim() === ""))
  );
}

/** 画像ブロックを入れる。入れたら true */
export function insertInkImage(
  editor: any,
  anchorBlockId: string | null,
  image: { url: string; name: string; cssWidth: number },
): boolean {
  if (!editor) return false;
  const pressed = anchorBlockId ? editor.getBlock?.(anchorBlockId) : null;
  const anchor = pressed ?? editor.document?.[editor.document.length - 1];
  if (!anchor) return false;
  editor.insertBlocks(
    [{ type: "image", props: { url: image.url, name: image.name, previewWidth: inkPreviewWidth(image.cssWidth) } }],
    anchor,
    "after",
  );
  // 置き換えるのは、押したブロックそのものが見つかったときだけ（末尾に落としたときは何も消さない）
  if (pressed && isSlashOnlyBlock(pressed)) editor.removeBlocks([pressed]);
  return true;
}
