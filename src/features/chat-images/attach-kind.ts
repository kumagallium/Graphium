// チャットの入力欄に落とす・ボタンで選ぶファイルの種類の見分け。
//
// 画像はこれまでどおり縮めて会話に添える。PDF・Word・Excel・PowerPoint・区切りテキストは
// 素材に入れてから会話に添える。それ以外（動画・音声・フォルダ・Markdown など）は
// チャットの入力欄が受け取らず、画面全体の取り込み（投入口）に任せる。
// 取り込み側の仕分け（intake/classify.ts の intakeKindOf）と同じ規則を使い、表を 2 つ持たない。

import { intakeKindOf } from "../intake/classify";
import { DELIMITED_FILE_ACCEPT } from "../data-import/file-kind";
import { isDocumentMime } from "../asset-browser/media-index";
import { isAcceptableImageFile } from "./encode";

export type ChatFileKind = "image" | "document";

/**
 * ファイル 1 件の種類（名前と MIME で見る。ドロップした後・ボタンで選んだ後に使う）。
 * 受け付けない種類は null
 */
export function chatFileKindOf(file: { name: string; type: string }): ChatFileKind | null {
  if (isAcceptableImageFile(file)) return "image";
  const kind = intakeKindOf({ path: file.name, name: file.name, type: file.type });
  return kind === "document" || kind === "data" ? "document" : null;
}

/**
 * 区切りテキストをドラッグしたときに付く MIME（OS・ブラウザによって差がある）。
 * text/plain は含めない: .txt のほか、OS が text/plain を付ける .md なども混ざり、ドロップ後に
 * 名前で判定すると添えられないものがありうる。ドラッグ中に受ける MIME は、名前で判定しても必ず添えられる種類だけにする
 */
const DELIMITED_DRAG_MIMES = new Set(["text/csv", "text/tab-separated-values", "application/csv"]);

/**
 * ドラッグ中の 1 件の種類。ドラッグの間は名前が見えず MIME でしか分からない。
 * MIME が空・知らない種類のものは null（動画・音声・フォルダ・Markdown など。見分けられないものも含む）
 */
export function chatDragKindOf(mime: string): ChatFileKind | null {
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf" || isDocumentMime(mime) || DELIMITED_DRAG_MIMES.has(mime)) return "document";
  return null;
}

/** ファイル選択の accept。画像と、素材に入れられる文書 */
export const CHAT_IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif";
export const CHAT_FILE_ACCEPT = [
  CHAT_IMAGE_ACCEPT,
  "application/pdf",
  ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx",
  DELIMITED_FILE_ACCEPT,
].join(",");
