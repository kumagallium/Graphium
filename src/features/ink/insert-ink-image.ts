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


const HEIGHT_KEY = "graphium.ink.lastHeight";

/** 最後に自分で決めた欄の高さ（次に開く欄の最初の高さ）。決めたことが無ければ最小の高さ */
export function rememberedInkHeight(): number {
  try {
    const saved = Number(window.localStorage.getItem(HEIGHT_KEY));
    if (Number.isFinite(saved) && saved >= INK_MIN_HEIGHT) return Math.min(INK_MAX_OPEN_HEIGHT, Math.round(saved));
  } catch {
    // 覚えていなくても、最小の高さで開ける
  }
  return INK_MIN_HEIGHT;
}

/** 欄の下の端を引っ張って決めた高さを覚える */
export function rememberInkHeight(height: number): void {
  try {
    window.localStorage.setItem(HEIGHT_KEY, String(Math.max(INK_MIN_HEIGHT, Math.round(height))));
  } catch {
    // 覚えられなくても、この欄の高さは変わっている
  }
}

/** 覚えた高さで開くときの上限（開いた欄が画面を埋めつくさないように） */
const INK_MAX_OPEN_HEIGHT = 1200;

/**
 * 手書きの欄を入れる。入れたブロックの id を返す（入れられなければ null）。
 *
 * - place "cursor"（スラッシュメニュー）: カーソルのあるブロックのすぐ下
 * - place "auto"（右下の道具のペンのボタン）: カーソルを置いたことがあればその下、無ければ末尾
 * - 入れる場所のブロックが空（スラッシュだけ）の段落なら、置き換える
 */
export function insertInkBlock(editor: any, place: "cursor" | "auto"): string | null {
  return insertBlockAtPlace(editor, { type: "ink", props: { strokes: "", height: rememberedInkHeight() } }, place);
}

/**
 * ブロックを 1 つ、書いている場所に入れる（手書きの欄・右下の道具の写真が使う）。
 * cursor はカーソルの行の下。auto は、カーソルを置いたことがあるエディタならカーソルの行の下、無ければ末尾
 */
export function insertBlockAtPlace(editor: any, block: { type: string; props?: Record<string, unknown> }, place: "cursor" | "auto"): string | null {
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
  const inserted = editor.insertBlocks([block], anchor, "after");
  // カーソルの行が空ならそこに入れた形にする。末尾に落としたときは、末尾の空行は消さない
  // （空行が無くなると、欄の下に文字を打つ場所が無くなる）
  if (useCursor && isSlashOnlyBlock(anchor) && doc.length > 1) editor.removeBlocks([anchor]);
  const id = inserted?.[0]?.id;
  return typeof id === "string" ? id : null;
}

/**
 * 書き直す画像の設定を、欄に持ち回る文字列にする。url と name は書き終えたときの新しい画像のものになる
 */
export function keptImageProps(imageProps: Record<string, unknown> | undefined): string {
  const { url: _url, name: _name, ...kept } = imageProps ?? {};
  return JSON.stringify(kept);
}

/** 持ち回った文字列を画像の props に戻す。共有の写しから来る値なので、型の合うものだけ使う */
function restoredImageProps(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw === "") return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!value || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ["caption", "textAlignment", "backgroundColor"]) {
    if (typeof v[key] === "string") out[key] = v[key];
  }
  if (typeof v.previewWidth === "number" && Number.isFinite(v.previewWidth) && v.previewWidth > 0) {
    out.previewWidth = v.previewWidth;
  }
  if (typeof v.showPreview === "boolean") out.showPreview = v.showPreview;
  return out;
}

/** 書き終えた欄を画像ブロックに替える。欄がもう無ければ false */
export function replaceInkWithImage(
  editor: any,
  blockId: string,
  image: { url: string; name: string; cssWidth: number },
): boolean {
  const block = editor?.getBlock?.(blockId);
  // 待つあいだに取り消されて画像に戻っていたら、上から入れない
  if (!block || block.type !== "ink") return false;
  // 作り直さずに種類だけ変える。id が同じなら、注釈・ラベル・リンクが付いたまま残る
  editor.updateBlock(block, {
    type: "image",
    props: {
      url: image.url,
      name: image.name,
      previewWidth: inkPreviewWidth(image.cssWidth),
      ...restoredImageProps(block.props?.fromImage),
    },
  });
  return true;
}

/**
 * 手書きの欄を開く（入れて、キーボードを引っ込め、欄が見えるところまで送る）。
 * ペンのボタン（ノートの上・キーボードの上）から呼ぶ
 */
export function openInkSpace(editor: any, place: "cursor" | "auto"): string | null {
  const id = insertInkBlock(editor, place);
  if (typeof document === "undefined") return id;
  // 出ているキーボードを引っ込める（書き始めに画面の大きさが変わらないように）
  const active = document.activeElement;
  if (typeof HTMLElement !== "undefined" && active instanceof HTMLElement) active.blur();
  if (id) {
    // 開いた欄が見えるところまで送る。送りは一瞬で済ませる: iPad は画面が動いている間のタッチを
    // 「動きを止める操作」に使ってページに渡さないので、なめらかに送ると、その間のペンが空振りする。
    // すぐに 1 回、キーボードが引っ込んで画面が落ち着いたころにもう 1 回（位置がずれた分を合わせる）
    const reveal = () =>
      document.querySelector(`[data-id=${JSON.stringify(id)}]`)?.scrollIntoView({ block: "center", behavior: "auto" });
    requestAnimationFrame(reveal);
    setTimeout(reveal, 320);
  }
  return id;
}
