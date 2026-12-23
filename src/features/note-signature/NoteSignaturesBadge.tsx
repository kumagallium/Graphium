// ノートの見出しの行に出す小さな印「署名 N」。押すと署名の一覧が開く。
// 取り下げた署名は数えない。0 件なら何も出さない。署名後に変更があるときは注意の色にする。

import { PenLine } from "lucide-react";
import { useT } from "../../i18n";
import { cn } from "@/lib/utils";

export function NoteSignaturesBadge({
  count,
  changed,
  onClick,
}: {
  /** 取り下げていない署名の数 */
  count: number;
  /** 1 件でも署名後に変更がある */
  changed: boolean;
  onClick?: () => void;
}) {
  const t = useT();
  if (count === 0) return null;
  const label = t("signature.badge", { count: String(count) });
  return (
    <button
      type="button"
      onClick={onClick}
      data-tooltip={changed ? t("signature.badgeChanged") : t("signature.badgeTooltip")}
      data-testid="note-signatures-badge"
      className={cn(
        "text-[10px] px-1.5 py-0.5 rounded-md shrink-0 inline-flex items-center gap-1 transition-colors",
        changed
          ? "bg-amber-500/15 text-amber-700 dark:text-amber-400 font-semibold"
          : "text-muted-foreground hover:text-foreground",
        onClick ? "cursor-pointer" : "cursor-default",
      )}
    >
      <PenLine size={10} />
      {label}
    </button>
  );
}
