// 素材を OS の既定のアプリ（Word / Excel / PowerPoint など）で開く（デスクトップ版のみ）
//
// Rust 側の open_media_in_app が `<root>/appdata/opened/{id}/{表示名}` に編集できる
// コピーを置いて開く。原本を直接渡さないのは、外のアプリでの保存が原本を書き換え、
// ノートや知識が引用している中身が黙って変わるのを防ぐため。コピーへの変更は
// Graphium に戻ったときに OpenedCopyNotice が知らせ、取り込むかを利用者が選ぶ。
// ブラウザ版はアプリを起動できないので、メニューの「原本をダウンロード」で代わりにする。

import { blockedExtOfName } from "../../lib/blocked-material-exts";
import { isTauri } from "../../lib/platform";
import { getActiveProvider } from "../../lib/storage/registry";
import type { MediaIndexEntry } from "./media-index";

/**
 * 「アプリで開く」で開ける拡張子。Rust（src-tauri/src/lib.rs の PLACE_OPENABLE_EXTS ＋
 * MATERIAL_OPENABLE_EXTRA_EXTS）の写しで、テストで突き合わせる。守りの本体は Rust 側で、
 * ここは開けないと分かる素材にボタンを出さないためのもの。
 */
export const OPEN_IN_APP_EXTS: ReadonlySet<string> = new Set([
  "pdf", "txt", "md", "csv", "tsv", "rtf", "docx", "xlsx", "pptx", "odt", "ods", "odp", "png",
  "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "mp3", "wav", "m4a", "flac", "ogg",
  "mp4", "mov", "m4v", "webm",
  "doc", "xls", "ppt", "pages", "numbers", "key", "epub",
]);

/** 素材の拒否表（実行形式など）に無いが、開けないと分かる拡張子 */
const UNOPENABLE_DOC_EXTS: ReadonlySet<string> = new Set([
  "svg", "html", "htm", "xhtml", "xml", "py", "pyw", "pyc",
  "docm", "xlsm", "pptm", "dotm", "xltm", "potm", "ppsm", "sldm", "xlsb", "xlt", "dot", "pot", "xlm", "pps",
]);

/**
 * 本体の拡張子が、素材の種類（MIME）から開けるものだと分かるか。本体の拡張子は取り込み時に
 * 決まり、名前を付け替えても変わらない。開くときは写しにその拡張子が足される
 * （lib.rs の opened_copy_file_name）ので、このときは表示名の末尾を見ない。
 * 旧形式の MIME（msword・vnd.ms-excel・vnd.ms-powerpoint）は .dot / .xlt / .pot / .pps にも
 * 付き、本体の拡張子が決まらないので入れない（名前で判定する）。
 */
const OPENABLE_BODY_MIMES: ReadonlySet<string> = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

/**
 * 名前の末尾が、開けないと分かる拡張子か（本体の種類が分からないときだけ使う）。名前は付け替えられるので「報告.v2」「Dr.Smith」の
 * ような末尾は拡張子とみなさない（開くときに本体の拡張子が足される）。知らない末尾には
 * ボタンを出し、開いてよいかは本体の拡張子を見る Rust 側が決める。
 */
function hasUnopenableExt(name: string): boolean {
  const trimmed = name.replace(/(?<![. ])[. ]+$/, "");
  const ext = trimmed.slice(trimmed.lastIndexOf(".") + 1).toLowerCase();
  if (!trimmed.includes(".") || OPEN_IN_APP_EXTS.has(ext)) return false;
  return UNOPENABLE_DOC_EXTS.has(ext) || blockedExtOfName(trimmed) !== null;
}

/** 「アプリで開く」を出せるか（デスクトップ版で、素材がこの端末のフォルダにあるドキュメント） */
export function canOpenInApp(
  entry: Pick<MediaIndexEntry, "type" | "name"> & Partial<Pick<MediaIndexEntry, "mimeType">>,
): boolean {
  if (!isTauri()) return false;
  if (entry.type !== "document") return false;
  if (!OPENABLE_BODY_MIMES.has(entry.mimeType ?? "") && hasUnopenableExt(entry.name)) return false;
  // 素材の実体が Graphium フォルダ（<root>/media）にあるときだけ。
  // 他のプロバイダ（Google ドライブ等）ではコピー元のファイルが手元に無い
  return getActiveProvider().id === "filesystem";
}

/**
 * Rust が「開いてよい種類の一覧に無いので開かない」と断ったときの印。
 * 画面には専用の文言（asset.openInAppBlocked）を出す。
 */
const BLOCKED_PREFIX = "blocked-executable-type";

export function isOpenInAppBlockedError(err: unknown): boolean {
  const msg = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  return msg.startsWith(BLOCKED_PREFIX);
}

/** 開けなかったときの画面文言のキー。断られた種類なら専用の文言にする */
export function openInAppFailureKey(err: unknown): "asset.openInAppBlocked" | "asset.openInAppFailed" {
  return isOpenInAppBlockedError(err) ? "asset.openInAppBlocked" : "asset.openInAppFailed";
}

/** 素材の読み取り専用コピーを既定のアプリで開く */
export async function openInApp(entry: Pick<MediaIndexEntry, "fileId" | "url" | "name">): Promise<void> {
  const provider = getActiveProvider();
  const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_media_in_app", { fileId, name: entry.name });
}
