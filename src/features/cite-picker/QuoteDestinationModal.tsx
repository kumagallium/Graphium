// 素材の一覧で「ノートに引用」を押したときの、行き先のノートを選ぶ窓。
// 窓の形は知見の引用ピッカー（CitePickerModal）を 1 件選びで使う。

import { useMemo } from "react";
import { useT } from "../../i18n";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import { CitePickerModal } from "./CitePickerModal";
import { orderQuoteDestinations } from "./quote-destinations";

export function QuoteDestinationModal({
  noteIndex,
  recentNoteIds,
  preferredNoteId,
  onPick,
  onPickNewNote,
  onClose,
}: {
  noteIndex: GraphiumIndex | null;
  /** 直近に開いた順 */
  recentNoteIds: string[];
  /** 横に開いているノートがあれば、それを最初の選択にする */
  preferredNoteId?: string | null;
  onPick: (note: NoteIndexEntry) => void;
  /** 引用できるノートがまだ 1 件も無いとき。新しいノートを作って引用する */
  onPickNewNote: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const { notes, defaultId } = useMemo(
    () => orderQuoteDestinations(noteIndex?.notes ?? [], recentNoteIds, preferredNoteId),
    [noteIndex, recentNoteIds, preferredNoteId],
  );
  return (
    <CitePickerModal
      noteIndex={noteIndex}
      destination={{
        title: t("asset.quoteToNotePickTitle"),
        confirmLabel: t("asset.quoteToNote"),
        notes,
        defaultId,
        // 一覧を読み込んでいる間は「無い」と決めない
        whenNoNotes: noteIndex
          ? { message: t("asset.quoteToNewNoteMessage"), confirmLabel: t("asset.quoteToNewNote"), onConfirm: onPickNewNote }
          : undefined,
      }}
      onConfirm={(entries) => {
        if (entries[0]) onPick(entries[0]);
      }}
      onClose={onClose}
    />
  );
}
