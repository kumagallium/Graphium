import type { MediaIndexEntry } from "../asset-browser/media-index";
import { linkedVersionsOf } from "../asset-browser/material-versions";

const newestFirst = (a: MediaIndexEntry, b: MediaIndexEntry) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt);

/**
 * 続きを足す先になる版。冊子の版のうち、一覧に出ているいちばん新しいもの。
 * いちばん新しい版が、外のアプリで直した PDF（冊子の印が無い）なら null。古い版に足すと、その直しが消えて見えるため
 */
export function appendableVersion(media: readonly MediaIndexEntry[], entry: MediaIndexEntry): MediaIndexEntry | null {
  const versions = linkedVersionsOf(media).get(entry.fileId) ?? media.filter((m) => m.fileId === entry.fileId);
  const newest = versions.filter((m) => !m.archivedAt && m.type === "pdf").sort(newestFirst)[0];
  return newest?.booklet ? newest : null;
}

/** 続きを足せる冊子（最新の版だけ。新しい順） */
export function listBooklets(media: readonly MediaIndexEntry[]): MediaIndexEntry[] {
  return media.filter((m) => m.booklet && !m.archivedAt && appendableVersion(media, m) === m).sort(newestFirst);
}
