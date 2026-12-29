// 新しいノートを横に開いたあとの「…を作りました　元に戻す」

import { t as tStatic } from "../../i18n";
import { getNoteBranchHost } from "../../lib/note-branch-host";
import { showUndoNotice } from "../../ui/undo-toast";

/** onUndone: 取り消せたあとに呼ぶ（横のノートを閉じる・元のノートへ戻る） */
export function showNewNoteNotice(note: { newId: string; title: string }, onUndone: () => void): void {
  showUndoNotice({
    message: tStatic("editor.newNoteDone"),
    onUndo: () => {
      void (async () => {
        const host = getNoteBranchHost();
        if (!host) return;
        try {
          if ((await host.undoNewNote(note)) === "done") onUndone();
          else alert(tStatic("editor.newNoteUndoEdited"));
        } catch (err) {
          console.error("作ったノートを取り消せませんでした:", err);
          alert(tStatic("editor.newNoteUndoFailed"));
        }
      })();
    },
  });
}
