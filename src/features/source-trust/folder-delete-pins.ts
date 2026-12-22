// フォルダを消す前に、フォルダの印で「参照しない」になっていた資料へ、印を直接付け直す対象を選ぶ。
//
// フォルダの削除はタグを剥がすだけで、中のノートや素材は残る。フォルダの印だけで外れていた
// 資料は、フォルダが消えた瞬間に印なしへ戻り、AI に渡るようになってしまう。
// 消す前に、いま外れている資料へ「参照しない」を直接付けて、外れたままにする。

import { trustKey } from "./trust";
import type { ExcludedSets, TrustMediaEntry } from "./trust-resolve";

type NoteLike = { noteId: string; noteContexts?: readonly string[] };

export type FolderDeletePins = { noteIds: string[]; mediaIds: string[] };

/**
 * 消すフォルダ（とその子）に入っていて、いま「参照しない」になっているノートと素材。
 * 素材は、自分に付けたフォルダが該当するものと、該当するノートで使われているもの。
 */
export function pinsBeforeFolderDelete(
  path: string,
  notes: readonly NoteLike[],
  media: readonly TrustMediaEntry[],
  excluded: ExcludedSets,
): FolderDeletePins {
  const key = trustKey(path);
  if (!key) return { noteIds: [], mediaIds: [] };
  const inFolder = (contexts: readonly string[] | undefined): boolean =>
    (contexts ?? []).some((c) => {
      const k = trustKey(c);
      return k === key || k.startsWith(`${key}/`);
    });
  const folderNotes = new Set(notes.filter((n) => inFolder(n.noteContexts)).map((n) => n.noteId));
  const noteIds = [...folderNotes].filter((id) => excluded.noteIds.has(id));
  const mediaIds = media
    .filter((m) => excluded.mediaIds.has(m.fileId))
    .filter((m) => inFolder(m.noteContexts) || (m.usedIn ?? []).some((u) => folderNotes.has(u.noteId)))
    .map((m) => m.fileId);
  return { noteIds, mediaIds };
}
