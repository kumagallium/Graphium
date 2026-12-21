// 右パネル・小窓のメモ 1 件の下の行: 左に日時と引用数、右にリアクション・編集・削除。
// 本文の右に操作を並べると本文の幅が狭くなるので、操作はすべてこの行に置く。
// ボタンは同じ IconButton（sm）で揃える（別々の大きさだと高さがずれる）。

import { Pencil, Trash2 } from "lucide-react";
import { IconButton } from "@/ui/icon-button";
import { formatDateTime } from "../../lib/format-datetime";
import { useT } from "../../i18n";
import { PanelReactionButtons } from "../reactions/PanelReactionButtons";
import type { CaptureEntry } from "../mobile-capture/capture-store";

export function MemoItemFooter({
  memo,
  reactions = false,
  onEdit,
  onDelete,
  page,
}: {
  memo: CaptureEntry;
  /** リアクションのボタンを出すか */
  reactions?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  /** 付け先のページ番号（素材のメモの一覧でだけ出す） */
  page?: number;
}) {
  const t = useT();
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-2 mt-1 text-text-tertiary"
      style={{ fontSize: 10 }}
    >
      <span className="inline-flex items-center gap-2 whitespace-nowrap">
        {formatDateTime(memo.createdAt)}
        {page !== undefined && <span>{t("memoTarget.page", { page: String(page) })}</span>}
        {memo.usedIn && memo.usedIn.length > 0 && (
          <span>{t("memo.citedCount", { count: String(memo.usedIn.length) })}</span>
        )}
      </span>
      {(reactions || onEdit || onDelete) && (
        <span className="inline-flex items-center gap-0.5 ml-auto">
          {reactions && <PanelReactionButtons captureId={memo.id} />}
          {onEdit && (
            <IconButton
              type="button"
              size="sm"
              aria-label={t("memo.edit")}
              data-tooltip={t("memo.edit")}
              className={onDelete ? "text-text-tertiary" : "text-text-tertiary -mr-1.5"}
              onClick={(e) => {
                // 削除と同じく、カードのブロック選択と混線させない
                e.stopPropagation();
                onEdit();
              }}
            >
              <Pencil />
            </IconButton>
          )}
          {onDelete && (
            <IconButton
              type="button"
              size="sm"
              aria-label={t("memo.delete")}
              // ボタンの内側の余白ぶん外へ出し、アイコンの右端を本文の右端に揃える
              className="text-text-tertiary -mr-1.5"
              onClick={(e) => {
                // カードのブロック選択と混線しないよう伝播を止める
                e.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 />
            </IconButton>
          )}
        </span>
      )}
    </div>
  );
}
