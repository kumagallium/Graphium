// 右下の「〜しました　元に戻す」。1 件だけ出し、次の操作で入れ替わり、数秒で消える。
// 置き場所と見え方は、版や AI の題のトーストと同じ（.gph-toast で入力欄をよける）。

import { useCallback, useEffect, useState } from "react";
import { useT } from "../i18n";

export const UNDO_TOAST_MS = 6000;

export type UndoNotice = { message: string; onUndo: () => void };

/** いま出している知らせ。show で入れ替え、時間が経つと消える。 */
export function useUndoToast(durationMs = UNDO_TOAST_MS) {
  // id は同じ文言が続いたときにもタイマーを掛け直すための通し番号
  const [notice, setNotice] = useState<(UndoNotice & { id: number }) | null>(null);
  const show = useCallback(
    (next: UndoNotice) => setNotice((prev) => ({ ...next, id: (prev?.id ?? 0) + 1 })),
    [],
  );
  const dismiss = useCallback(() => setNotice(null), []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), durationMs);
    return () => window.clearTimeout(timer);
  }, [notice, durationMs]);
  return { notice, show, dismiss };
}

export function UndoToast({
  message,
  onUndo,
  onDone,
}: UndoNotice & { onDone?: () => void }) {
  const t = useT();
  return (
    <div
      role="status"
      data-testid="undo-toast"
      className="gph-toast fixed bottom-6 right-6 z-[300] flex max-w-[min(420px,calc(100vw-48px))] items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md"
    >
      <span className="min-w-0 flex-1 truncate">{message}</span>
      <button
        type="button"
        onClick={() => {
          onUndo();
          onDone?.();
        }}
        className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-muted [@media(hover:none)]:px-3 [@media(hover:none)]:py-2 [@media(hover:none)]:-my-1.5"
      >
        {t("common.undo")}
      </button>
    </div>
  );
}
