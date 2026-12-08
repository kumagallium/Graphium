// 共有ノートを見ている間だけ持つ「blob の hash → 見る用の URL」の控え。
//
// 共有ノートの画像は、見る側（SharedNotePreview）が本文の url を blob: URL に差し替えて描く。
// カスタムブロック（mcpApp）の HTML・静止画は props.url を持たず fileId で参照するので、
// 差し替えられない。そこで、見る側が作った blob: URL をここに登録し、ブロックの側が
// `shared-blob:<hash>` からここを引いて読む。
//
// 中身の hash で引くので、登録元（どの共有フォルダ・どのノート）は問わない。
// 読むときは中身の hash を確かめ直すので、ここの URL を信用しきらない。

/** `shared-blob:<hash>` の接頭辞（features/sharing/auto-blob.ts の makeSharedBlobUrl と同じ形） */
export const SHARED_BLOB_PREFIX = "shared-blob:";

/** fileId が共有の blob 参照か */
export function isSharedBlobRef(fileId: string): boolean {
  return fileId.startsWith(SHARED_BLOB_PREFIX);
}

/** `shared-blob:sha256:<hex>` から "sha256:<hex>" を取り出す。形が違えば null */
export function sharedBlobHashOf(fileId: string): string | null {
  if (!isSharedBlobRef(fileId)) return null;
  const hash = fileId.slice(SHARED_BLOB_PREFIX.length);
  return /^sha256:[0-9a-f]{64}$/.test(hash) ? hash : null;
}

// 同じ hash を複数の画面（プレビュー）が登録しうるので、hash ごとに URL の集合を持つ
const urls = new Map<string, Set<string>>();

/** 見る用の URL を登録する（同じ hash に複数登録できる） */
export function registerSharedBlobUrl(hash: string, url: string): void {
  const set = urls.get(hash) ?? new Set<string>();
  set.add(url);
  urls.set(hash, set);
}

/** 登録を外す。外すのはその URL の登録だけ（同じ hash の別の画面の登録は残す） */
export function unregisterSharedBlobUrl(hash: string, url: string): void {
  const set = urls.get(hash);
  if (!set) return;
  set.delete(url);
  if (set.size === 0) urls.delete(hash);
}

/** hash に対応する、生きている見る用の URL のどれか（最後に登録したもの）。無ければ null */
export function getSharedBlobUrl(hash: string): string | null {
  const set = urls.get(hash);
  if (!set || set.size === 0) return null;
  return [...set][set.size - 1];
}
