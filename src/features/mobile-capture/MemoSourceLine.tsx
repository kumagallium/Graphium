// メモの付け先を 1 行で見せる部品（カード・リスト・詳細で共通）。
// アイコンはクイックメモの付け先チップ（MemoTargetChip）と同じ。
// onOpen があり、開く先が残っているときだけ押せる。

import { useT } from "../../i18n";
import { cn } from "@/lib/utils";
import { memoTargetIcon } from "./MemoTargetChip";
import type { MemoSourceView } from "./memo-source";

export function MemoSourceLine({
  source,
  onOpen,
  className,
}: {
  source: MemoSourceView;
  onOpen?: () => void;
  className?: string;
}) {
  const t = useT();
  const Icon = memoTargetIcon(source.kind, source.assetType);
  const page = source.page !== undefined ? t("memoTarget.page", { page: String(source.page) }) : null;
  const name = page ? `${source.label} ${page}` : source.label;
  const body = (
    <>
      <Icon size={12} className="shrink-0" aria-hidden />
      <span className="truncate">{source.label}</span>
      {page && <span className="shrink-0 tabular-nums">{page}</span>}
    </>
  );
  const base = "flex min-w-0 max-w-full items-center gap-1 text-xs text-muted-foreground";
  const label = t("memoTarget.label", { name });
  if (onOpen && source.open) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
        aria-label={label}
        data-tooltip={label}
        data-test="memoSourceLine"
        className={cn(base, "text-left hover:text-primary hover:underline transition-colors", className)}
      >
        {body}
      </button>
    );
  }
  return (
    <div role="group" aria-label={label} data-tooltip={label} data-test="memoSourceLine" className={cn(base, className)}>
      {body}
    </div>
  );
}
