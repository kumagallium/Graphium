// 引用の行き先の候補。自分のノートだけ（AI のページ・ゴミ箱・アーカイブは除く）を、
// 直近に開いた順、次に更新の新しい順で並べる。

import type { NoteIndexEntry } from "../navigation/index-file";

export function orderQuoteDestinations(
  all: NoteIndexEntry[],
  recentNoteIds: string[],
  preferredNoteId?: string | null,
): { notes: NoteIndexEntry[]; defaultId?: string } {
  const usable = all.filter(
    (n) => n.source !== "ai" && !n.wikiKind && !n.deletedAt && !n.archivedAt && !n.noteId.includes(":"),
  );
  const rank = new Map<string, number>();
  [preferredNoteId, ...recentNoteIds].forEach((id, i) => {
    if (id && !rank.has(id)) rank.set(id, i);
  });
  const notes = [...usable].sort(
    (a, b) =>
      (rank.get(a.noteId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.noteId) ?? Number.MAX_SAFE_INTEGER) ||
      new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime(),
  );
  return { notes, defaultId: notes[0]?.noteId };
}
