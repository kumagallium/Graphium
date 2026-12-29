// ファイルの行（file ブロック）の名前を押したら、その素材を横に開く。
// ドロップ・貼り付けで入った PDF や Word は 1 行になり、ほかに開く道が無い。

import { getActiveProvider } from "../../lib/storage/registry";
import type { MediaIndex, MediaIndexEntry } from "./media-index";

/**
 * 押した先がファイルの行の名前（かアイコン）で、素材に登録があれば返す。
 * 行の残りは対象外にして、ブロックを選ぶ操作を残す。
 * 修飾キーつきは範囲選択などに使うので対象外。
 */
export function fileRowEntryAt(
  e: MouseEvent,
  mediaIndex: Pick<MediaIndex, "media"> | null | undefined,
): MediaIndexEntry | null {
  if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return null;
  const name = (e.target as Element | null)?.closest?.(".bn-file-name, .bn-file-icon");
  const url = name?.closest('[data-content-type="file"]')?.getAttribute("data-url");
  if (!url) return null;
  let fileId: string | null | undefined;
  try {
    fileId = getActiveProvider().extractFileId(url);
  } catch {
    return null;
  }
  if (!fileId) return null;
  return mediaIndex?.media.find((m) => m.fileId === fileId) ?? null;
}
