// 一覧で選んだノートに、AI がまとめてタイトルを付けるダイアログ（確かめてから付ける）

import { useT } from "../../i18n";
import { RenameReviewDialog, type RenameItem, type RenameProposal } from "@/ui/rename-review-dialog";

/** 続けてこの件数だけ失敗したら止める（モデルにつながらないときに全件ぶん待たせない） */
const STOP_AFTER_ERRORS = 3;

export function BulkNoteTitleDialog({
  notes,
  propose,
  onApply,
  onClose,
}: {
  notes: RenameItem[];
  propose: (noteId: string, signal: AbortSignal) => Promise<RenameProposal>;
  onApply: (renames: { id: string; newName: string }[]) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <RenameReviewDialog
      items={notes}
      propose={({ id }, signal) => propose(id, signal)}
      stopAfterErrors={STOP_AFTER_ERRORS}
      texts={{
        title: t("noteTitle.bulk.title"),
        hint: t("noteTitle.bulk.hint"),
        progress: (done, total) => t("noteTitle.bulk.progress", { done: String(done), total: String(total) }),
        pending: t("noteTitle.bulk.pending"),
        unchanged: t("asset.bulkTitleUnchanged"),
        duplicate: t("noteTitle.bulk.duplicate"),
        stopped: t("noteTitle.bulk.stopped"),
        apply: (count) => t("noteTitle.bulk.apply", { count: String(count) }),
        applying: t("asset.bulkTitleApplying"),
      }}
      onApply={onApply}
      onClose={onClose}
    />
  );
}
