// ナレッジ化の続き（控え）を回すときの、素材・メモの元の資料探し。
//
// ゴミ箱に入れた資料・見つからない資料は null（本文を AI に送らない）。
// 「参照しない」の判定はここでは見ない（取り込みの入口 allowIngestSource・トピックの段が見る）。

import { isTrashedMedia, type MediaIndexEntry } from "../asset-browser/media-index";
import { mediaKnowledgeSourceId } from "../wiki/ingest-skip";

export type ResumeSource = { media?: MediaIndexEntry; memoText?: string };

export function findResumeSource(
  id: string,
  media: readonly MediaIndexEntry[] | undefined,
  captures: readonly { id: string; text?: string; deletedAt?: string }[] | undefined,
): ResumeSource | null {
  const entry = media?.find((m) => !isTrashedMedia(m) && mediaKnowledgeSourceId(m) === id);
  if (entry) return { media: entry };
  if (!id.startsWith("memo:")) return null;
  const memoText = captures?.find((c) => !c.deletedAt && `memo:${c.id}` === id)?.text?.trim();
  return memoText ? { memoText } : null;
}
