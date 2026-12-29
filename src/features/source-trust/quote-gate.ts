// 本文の一部を「AI に聞く」の引用にする前の確認。
// 入口は、⠿ のメニュー・複数のブロックを選んだときの帯・文字の選択・共有ノートの横のチャットの 4 つ。
//
// データ表の行と録音の発言は、本文ではなく素材から描いている。「参照しない」の素材なら引用に入れない。
// 印と索引を待つのは、それを描くブロックが引用に掛かるときだけにする。索引は揃うまで 1 分かかることが
// あり、関係のない段落を聞くときまで待たせない。

import { parseDataTableSource } from "../../blocks/data-table/source";
import { t } from "../../i18n";
import { isPlainObject } from "../../lib/shape";
import { getActiveProvider } from "../../lib/storage/registry";
import { ensureAiGate, isMediaExcludedFromAi } from "./ai-gate";
import { peekNoteBlockedFromAi } from "./peek-note-gate";

/** ブロックとその子が中身を描いている素材（データ表・録音）の id */
function shownMediaIds(blocks: readonly unknown[]): string[] {
  return blocks.flatMap((block) => {
    if (!isPlainObject(block)) return [];
    const props = isPlainObject(block.props) ? block.props : {};
    let fileId: unknown;
    if (block.type === "dataTable") fileId = parseDataTableSource(props.source)?.fileId;
    else if (block.type === "meetingTranscript") fileId = props.fileId;
    const inside = Array.isArray(block.children) ? shownMediaIds(block.children) : [];
    return typeof fileId === "string" && fileId !== "" ? [fileId, ...inside] : inside;
  });
}

/**
 * このブロックを引用にするとき、中身を書かない素材かの判定（blocks/markdown-block.ts の hideMedia に渡す）。
 * null なら、印を読めなかったので引用しない（理由はここで出す）
 */
export async function quoteMediaHider(blocks: readonly unknown[]): Promise<((fileId: string) => boolean) | null> {
  if (shownMediaIds(blocks).length === 0) return () => false;
  try {
    await ensureAiGate();
  } catch {
    window.alert(t("trust.loadFailed"));
    return null;
  }
  return isMediaExcludedFromAi;
}

/** 画面の選択が掛かっている、データ表と録音のブロック */
function mediaBlocksIn(editor: any, selection: Selection): unknown[] {
  const root: HTMLElement | undefined = editor.domElement;
  if (!root || selection.rangeCount === 0) return [];
  const range = selection.getRangeAt(0);
  return [...root.querySelectorAll('[data-content-type="dataTable"], [data-content-type="meetingTranscript"]')]
    .filter((el) => range.intersectsNode(el))
    .map((el) => editor.getBlock(el.closest("[data-id]")?.getAttribute("data-id") ?? ""));
}

/**
 * 選んだ文字の引用。null なら引用しない（理由があるときは、ここで出す）。
 * 画面の選択には、データ表の行や録音の発言も文字として入る。「参照しない」の素材に掛かっていたら、
 * 本文の文字だけを取り直す（行と発言は本文には無い）
 */
export async function quoteSelectedText(editor: any, peekNoteId: string | null): Promise<string | null> {
  const selection = window.getSelection();
  const text = selection?.toString().trim();
  if (!selection || !text) return null;
  // 待つ間に選び直せるので、先に控える
  const blocks = mediaBlocksIn(editor, selection);
  const state = editor.prosemirrorState;

  if (await peekNoteBlockedFromAi(peekNoteId)) return null;
  const hideMedia = await quoteMediaHider(blocks);
  if (!hideMedia) return null;
  if (!shownMediaIds(blocks).some(hideMedia)) return text;
  const { from, to } = state.selection;
  const body: string = state.doc.textBetween(from, to, "\n").trim();
  if (body === "") window.alert(t("trust.materialBlocked"));
  return body || null;
}

/**
 * 画像のブロックを引用にしたときの文字（名前・キャプション・読み取った文字）。null なら引用しない（理由はここで出す）。
 * Markdown にした画像は、AI が開けない URL か、画像のデータそのもの（data:）の長い文字列になるので使わない
 */
export async function quoteImageBlock(block: any, ocrText: string): Promise<string | null> {
  const props = isPlainObject(block?.props) ? block.props : {};
  let fileId: string | null = null;
  try {
    fileId = getActiveProvider().extractFileId(String(props.url ?? ""));
  } catch {
    // 素材ではない画像（外の URL・貼り込んだデータ）
  }
  if (fileId) {
    try {
      await ensureAiGate();
    } catch {
      window.alert(t("trust.loadFailed"));
      return null;
    }
    if (isMediaExcludedFromAi(fileId)) {
      window.alert(t("trust.materialBlocked"));
      return null;
    }
  }
  const name = String(props.name ?? "").trim();
  const caption = String(props.caption ?? "").trim();
  const text = ocrText.trim();
  return [
    t("aiChat.quotedImage", { name: name || "-" }),
    caption,
    text && `${t("aiChat.quotedImageText")}\n${text}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
