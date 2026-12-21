// 手書きの欄をノートに入れる・書き終えた欄を標準の画像ブロックに替える
//
// 書いている間は手書きの欄（blocks/ink）で、書き終えると画像ブロックになる。
// 画像にするのは、書き出し・素材の一覧・画像の文字の読み取り（検索）がそのまま効くから。

import { INK_MIN_HEIGHT } from "./ink-model";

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

// ── 画像を素材に保存する口（エディタごと） ──
// 手書きの欄はエディタの中のブロックで、保存先（どのノートの素材にするか）を自分では知らない。
// ノートの画面（note-app / SidePeek）が、自分のエディタに結んで登録する

export type InkUpload = (file: File) => Promise<string>;

const uploads = new WeakMap<object, InkUpload>();
// 利用者がカーソルを置いたことのあるエディタ（置いたことが無ければ、ボタンからは末尾に入れる）
const focused = new WeakSet<object>();

export function setInkUpload(editor: object | null | undefined, fn: InkUpload | null): void {
  if (!editor) return;
  if (fn) uploads.set(editor, fn);
  else uploads.delete(editor);
}

export function getInkUpload(editor: object | null | undefined): InkUpload | null {
  return (editor && uploads.get(editor)) || null;
}

/** このエディタで手書きの欄を入れられるか（保存の口が無いエディタでは入口を出さない） */
export function canInsertInk(editor: object | null | undefined): boolean {
  return !!editor && uploads.has(editor);
}

export function markInkEditorFocused(editor: object | null | undefined): void {
  if (editor) focused.add(editor);
}

/**
 * 手書きの欄を入れる。入れたブロックの id を返す（入れられなければ null）。
 *
 * - place "cursor"（スラッシュメニュー）: カーソルのあるブロックのすぐ下
 * - place "auto"（ノートの上のペンのボタン）: カーソルを置いたことがあればその下、無ければ末尾
 * - 入れる場所のブロックが空（スラッシュだけ）の段落なら、置き換える
 */
export function insertInkBlock(editor: any, place: "cursor" | "auto"): string | null {
  const doc: any[] = editor?.document ?? [];
  if (doc.length === 0) return null;
  let anchor: any = null;
  if (place === "cursor" || focused.has(editor)) {
    try {
      anchor = editor.getTextCursorPosition?.()?.block ?? null;
    } catch {
      anchor = null;
    }
  }
  const useCursor = !!anchor;
  if (!anchor) anchor = doc[doc.length - 1];
  const inserted = editor.insertBlocks(
    [{ type: "ink", props: { strokes: "", height: INK_MIN_HEIGHT } }],
    anchor,
    "after",
  );
  // カーソルの行が空ならそこに入れた形にする。末尾に落としたときは、末尾の空行は消さない
  // （空行が無くなると、欄の下に文字を打つ場所が無くなる）
  if (useCursor && isSlashOnlyBlock(anchor) && doc.length > 1) editor.removeBlocks([anchor]);
  const id = inserted?.[0]?.id;
  return typeof id === "string" ? id : null;
}

/** 書き終えた欄を画像ブロックに替える。欄がもう無ければ false */
export function replaceInkWithImage(
  editor: any,
  blockId: string,
  image: { url: string; name: string; cssWidth: number },
): boolean {
  const block = editor?.getBlock?.(blockId);
  if (!block) return false;
  editor.replaceBlocks(
    [block],
    [{ type: "image", props: { url: image.url, name: image.name, previewWidth: inkPreviewWidth(image.cssWidth) } }],
  );
  return true;
}
