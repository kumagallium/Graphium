// ナレッジのもとになったノート・素材の名前を引く（ページの帯と、トピックの一覧で共用）

import type { MediaIndex } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { parseExternalSource } from "../network-graph/external-source";

// 外部ソース ID（pdf:/url:/document:/conversation:/chat:/memo:）のラベルを mediaIndex から解決する。
// pdf / document は mediaFileId、url はブックマーク URL でメディアを引く。
export function resolveExternalLabel(
  kind: string,
  key: string,
  mediaIndex: MediaIndex | null,
): string {
  if (kind === "chat") return "AI Chat";
  if (kind === "memo") return "Memo";
  if (mediaIndex) {
    if (kind === "url") {
      const m = mediaIndex.media.find((e) => e.type === "url" && e.url === key);
      if (m) return m.name || key;
      return key;
    }
    // pdf / document は fileId 一致で引く
    const m = mediaIndex.media.find((e) => e.fileId === key);
    if (m) return m.name;
  }
  if (kind === "url") return key;
  // conversation は引けないとき題だけ（短縮 ID は付けない）
  if (kind === "conversation") return "AI conversation";
  const labelPrefix = kind === "pdf" ? "PDF" : "Document";
  return `${labelPrefix} ${key.slice(0, 8)}`;
}

/**
 * 出どころの id → 名前。引けないノート（索引に無い）は undefined。
 * 一覧は行ごとに何度も引くので、索引を先に Map にしておく
 */
export function createSourceNameResolver(
  noteIndex: GraphiumIndex | null,
  mediaIndex: MediaIndex | null,
): (id: string) => string | undefined {
  const notes = new Map<string, string>();
  for (const e of noteIndex?.notes ?? []) if (e.title) notes.set(e.noteId, e.title);
  const files = new Map<string, string>();
  const urls = new Map<string, string>();
  for (const m of mediaIndex?.media ?? []) {
    if (!m.name) continue;
    files.set(m.fileId, m.name);
    if (m.type === "url" && m.url && !urls.has(m.url)) urls.set(m.url, m.name);
  }
  return (id) => {
    const ext = parseExternalSource(id);
    if (!ext) return notes.get(id);
    return (ext.kind === "url" ? urls : files).get(ext.key) ?? resolveExternalLabel(ext.kind, ext.key, null);
  };
}
