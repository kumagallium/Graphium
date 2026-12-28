// 選んだ素材を、中のタイトル（URL はページの題）で一括して名前を付け直すダイアログ
//
// 画面は RenameReviewDialog（ノートの一括のタイトル付けと共通）。ここは中のタイトルの読み方だけを持つ。

import { useRef } from "react";
import { RenameReviewDialog } from "@/ui/rename-review-dialog";
import { useT } from "../../i18n";
import type { MediaIndexEntry } from "./media-index";
import { titleToName } from "./document-info";
import { readMaterialTitle } from "./material-title";

export function BulkTitleRenameDialog({
  entries,
  onApply,
  onClose,
}: {
  entries: MediaIndexEntry[];
  /** チェックされた行の（素材, 新しい名前）。順に改名する */
  onApply: (items: { entry: MediaIndexEntry; newName: string }[]) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  // 開いた時点の対象で固定する
  const byId = useRef(new Map(entries.map((entry) => [entry.fileId, entry]))).current;
  return (
    <RenameReviewDialog
      items={entries.map((entry) => ({ id: entry.fileId, name: entry.name }))}
      propose={async ({ id }) => {
        const entry = byId.get(id)!;
        try {
          const title = await readMaterialTitle(entry);
          return title ? { name: titleToName(title, entry.name) } : { skipped: t("asset.bulkTitleNotFound") };
        } catch {
          return { error: t("asset.bulkTitleReadFailed") };
        }
      }}
      texts={{
        title: t("asset.bulkTitleDialogTitle"),
        hint: t("asset.bulkTitleDialogHint"),
        progress: (done, total) => t("asset.bulkTitleReading", { done: String(done), total: String(total) }),
        pending: t("asset.titleReading"),
        unchanged: t("asset.bulkTitleUnchanged"),
        duplicate: t("asset.bulkTitleDuplicate"),
        apply: (count) => t("asset.bulkTitleApply", { count: String(count) }),
        applying: t("asset.bulkTitleApplying"),
      }}
      onApply={(renames) => onApply(renames.map(({ id, newName }) => ({ entry: byId.get(id)!, newName })))}
      onClose={onClose}
    />
  );
}
