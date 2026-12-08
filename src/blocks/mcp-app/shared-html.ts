// 共有ノートの中のカスタムブロック（mcpApp）が持つ `shared-blob:<hash>` の参照を読む。
//
// 共有ノートを見る画面（SharedNotePreview）が、共有の置き場から読んだ blob の見る用 URL を
// hash で登録しておく（lib/storage/shared/blob-view-registry）。ここはそれを hash で引いて読む。
// 画像のように本文の url を差し替えられない（ブロックは fileId で参照する）ための道。

import { computeBlobHash } from "../../lib/storage/shared/hash";
import { getSharedBlobUrl, sharedBlobHashOf } from "../../lib/storage/shared/blob-view-registry";
import { HTML_BLOCK_MAX_BYTES, utf8Bytes } from "../../features/custom-blocks/html-block";

/**
 * 共有の blob の HTML を文字として読む。読めない・hash が合わない・大きすぎるときは例外。
 * 登録された URL を信用しきらず、読んだ中身の hash が参照の hash と一致することを確かめる
 * （取り違え・すり替えの守り）。大きさは文字にする前に確かめる
 */
export async function loadSharedHtml(fileId: string): Promise<string> {
  const hash = sharedBlobHashOf(fileId);
  if (!hash) throw new Error("bad shared blob ref");
  const url = getSharedBlobUrl(hash);
  if (!url) throw new Error("no url");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (blob.size > HTML_BLOCK_MAX_BYTES) throw new Error("too large");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if ((await computeBlobHash(bytes)) !== hash) throw new Error("hash mismatch");
  const text = new TextDecoder().decode(bytes);
  if (utf8Bytes(text) > HTML_BLOCK_MAX_BYTES) throw new Error("too large");
  return text;
}
