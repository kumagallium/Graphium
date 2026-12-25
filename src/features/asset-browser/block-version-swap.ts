// ノートの素材ブロック（画像・動画・PDF）が古い版を指しているとき、新しい版へ差し替える純関数。
// 差し替えは利用者の操作だけで行う（勝手には替えない）。書き換えるのはそのブロックの url と name だけで、
// 元に戻すのはエディタの取り消し。素材の索引は変えない。

import { mediaUrlForActiveProvider } from "../../lib/storage/registry";
import { resolveBlockMaterial, type BlockLike } from "./block-material";
import { newerVersionOf } from "./material-versions";
import type { MediaIndex, MediaIndexEntry, MediaType } from "./media-index";
import { ownTable } from "../../lib/own-table";

/** ブロックの種類に入れられる素材の種類 */
const BLOCK_MEDIA_TYPE: Record<string, MediaType> = ownTable({
  image: "image",
  video: "video",
  pdf: "pdf",
});

export type SwapTarget = {
  /** ブロックが今指している素材 */
  current: MediaIndexEntry;
  /** 差し替え先（同じ種類のいちばん新しい版） */
  newest: MediaIndexEntry;
};

/** ブロックを差し替えられる先を返す。最新・素材に引けない・ブロックに入らない種類なら null */
export function swapTargetFor(
  block: BlockLike | null | undefined,
  mediaIndex: Pick<MediaIndex, "media"> | null | undefined,
  extractFileId?: (url: string) => string | null | undefined,
): SwapTarget | null {
  const current = resolveBlockMaterial(block, mediaIndex, extractFileId);
  if (!current || !mediaIndex || !block?.type) return null;
  const newest = newerVersionOf(mediaIndex.media, current.fileId);
  if (!newest || newest.type !== BLOCK_MEDIA_TYPE[block.type]) return null;
  return { current, newest };
}

/**
 * ブロックの指す素材を newest に替える。キャプションなど他の props は触らない。
 * ブロックが無い・書き換えに失敗したら false
 */
export function swapBlockToVersion(
  editor: any,
  blockId: string,
  newest: Pick<MediaIndexEntry, "fileId" | "name" | "url">,
  urlFor: (fileId: string) => string = mediaUrlForActiveProvider,
): boolean {
  let url: string;
  try {
    url = urlFor(newest.fileId) || newest.url;
  } catch {
    url = newest.url;
  }
  // 空の url を書くと素材の無いブロックになるので、書かない
  if (!url) return false;
  try {
    if (!editor?.getBlock?.(blockId)) return false;
    editor.updateBlock(blockId, { props: { url, name: newest.name } });
    return true;
  } catch {
    return false;
  }
}
