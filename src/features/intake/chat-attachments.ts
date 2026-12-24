// 取り込み完了の「AI に聞く」で、新しいチャットの参照に付けるものを選ぶ

import type { MediaIndexEntry } from "../asset-browser/media-index";
import { isMentionableAsset } from "../ai-assistant/chat-mention";

/**
 * 参照に付ける数の上限。添えたものは 1 件ごとに本文が AI に渡るので、
 * 大量に取り込んだあとに全部を付けると送れなくなる。超えた分は付けない（付いた分はチップで見える）
 */
export const INTAKE_CHAT_ATTACH_MAX = 10;

/** ノートを先に、素材は本文を AI に渡せる種類だけ（画像・音声・動画は付けない） */
export function intakeChatAttachments(
  noteIds: readonly string[],
  mediaFileIds: readonly string[],
  media: readonly MediaIndexEntry[],
): { noteIds: string[]; assetIds: string[] } {
  const notes = [...new Set(noteIds)].slice(0, INTAKE_CHAT_ATTACH_MAX);
  const byId = new Map(media.map((m) => [m.fileId, m]));
  const assets = [...new Set(mediaFileIds)]
    .filter((id) => {
      const entry = byId.get(id);
      return !!entry && isMentionableAsset(entry);
    })
    .slice(0, INTAKE_CHAT_ATTACH_MAX - notes.length);
  return { noteIds: notes, assetIds: assets };
}
