// 選んだものの新しい名前を 1 件ずつ考え、「いまの名前 → 新しい名前」を確かめてから付け直すダイアログ
//
// 素材（ファイルの中のタイトル）とノート（AI が考えるタイトル）で共通。名前の求め方は propose が決める。
// 案を出せない行・変更なしの行はチェックできない（理由を薄く出す）。
// 確定は、チェックした行だけを onApply へ渡す（実際の改名は呼び出し側）。
// 同じ新しい名前が複数の行に出たら、どれもチェックを外して印を出す（テンプレートの既定の題など、
// 中身と関係の無い題で全部が同じ名前になるのを防ぐ）。

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useT } from "../i18n";
import { ownGet, ownSet } from "../lib/own-table";

export type RowState =
  | { status: "ready"; newName: string; checked: boolean; duplicate?: boolean }
  | { status: "unchanged" }
  /** 案を出せない。reason をそのまま行に出す */
  | { status: "skipped"; reason: string }
  /** 失敗。続けて起きたら残りを試さずに止める（stopAfterErrors） */
  | { status: "error"; reason: string };

export type RenameItem = { id: string; name: string };
export type RenameProposal = { name: string } | { skipped: string } | { error: string };

export type RenameReviewTexts = {
  title: string;
  hint: string;
  /** 進み具合（done / total を埋めた文） */
  progress: (done: number, total: number) => string;
  pending: string;
  unchanged: string;
  duplicate: string;
  /** エラーが続いて試さなかった行に出す理由 */
  stopped?: string;
  apply: (count: number) => string;
  applying: string;
};

export function RenameReviewDialog({
  items,
  propose,
  texts,
  onApply,
  onClose,
  stopAfterErrors = Infinity,
}: {
  items: RenameItem[];
  /** 新しい名前の案を出す。閉じると signal が中断される */
  propose: (item: RenameItem, signal: AbortSignal) => Promise<RenameProposal>;
  texts: RenameReviewTexts;
  /** チェックされた行の（id, 新しい名前） */
  onApply: (renames: { id: string; newName: string }[]) => Promise<void>;
  onClose: () => void;
  /** この件数だけ続けて失敗したら、残りを試さない */
  stopAfterErrors?: number;
}) {
  const t = useT();
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [applying, setApplying] = useState(false);
  // 開いた時点の対象で固定する（親の再描画で読み直さない）
  const targetsRef = useRef(items);
  const proposeRef = useRef(propose);
  const stoppedTextRef = useRef(texts.stopped ?? "");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      let errors = 0;
      // 巨大な実体を同時に抱えず、AI にも一度に頼みすぎないよう 1 件ずつ進める
      for (const item of targetsRef.current) {
        if (controller.signal.aborted) return;
        let next: RowState;
        if (errors >= stopAfterErrors) {
          next = { status: "skipped", reason: stoppedTextRef.current };
        } else {
          const proposal = await proposeRef.current(item, controller.signal);
          if ("name" in proposal) {
            next = isSameTitle(proposal.name, item.name)
              ? { status: "unchanged" }
              : { status: "ready", newName: proposal.name, checked: true };
          } else if ("error" in proposal) {
            next = { status: "error", reason: proposal.error };
          } else {
            next = { status: "skipped", reason: proposal.skipped };
          }
          errors = next.status === "error" ? errors + 1 : 0;
          if (next.status === "error" && errors >= stopAfterErrors) errors = stopAfterErrors;
        }
        if (controller.signal.aborted) return;
        setRows((prev) => markDuplicates({ ...prev, [item.id]: next }, item.id));
      }
    })();
    return () => controller.abort();
  }, [stopAfterErrors]);

  const total = targetsRef.current.length;
  const done = Object.keys(rows).length;
  const reading = done < total;
  const checkedItems = useMemo(
    () =>
      targetsRef.current.flatMap(({ id }) => {
        const r = ownGet(rows, id);
        return r?.status === "ready" && r.checked && r.newName.trim() ? [{ id, newName: r.newName.trim() }] : [];
      }),
    [rows],
  );

  const patchReady = (id: string, patch: { newName?: string; checked?: boolean }) =>
    setRows((prev) => {
      const r = prev[id];
      return r?.status === "ready" ? { ...prev, [id]: { ...r, ...patch } } : prev;
    });

  const handleApply = async () => {
    if (applying || checkedItems.length === 0) return;
    setApplying(true);
    try {
      await onApply(checkedItems);
    } finally {
      setApplying(false);
      onClose();
    }
  };

  const reasonOf = (r: RowState | undefined): string => {
    if (!r) return texts.pending;
    if (r.status === "unchanged") return texts.unchanged;
    return r.status === "ready" ? "" : r.reason;
  };

  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div role="dialog" aria-modal="true" aria-label={texts.title} className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-2xl w-full mx-4 flex flex-col max-h-[80vh]">
        <h3 className="text-sm font-semibold text-foreground mb-1">
          {texts.title}
        </h3>
        <p className="text-xs text-muted-foreground mb-3 flex items-center gap-1.5">
          {reading ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              {texts.progress(done, total)}
            </>
          ) : (
            texts.hint
          )}
        </p>
        <div className="flex-1 overflow-auto border border-border rounded">
          {targetsRef.current.map((item) => {
            const r = ownGet(rows, item.id);
            const reason = reasonOf(r);
            return (
              <div
                key={item.id}
                className="flex items-start gap-2 px-3 py-2 border-b border-border/50 last:border-b-0"
              >
                <input
                  type="checkbox"
                  aria-label={item.name}
                  checked={r?.status === "ready" && r.checked}
                  disabled={r?.status !== "ready" || applying}
                  onChange={(e) => patchReady(item.id, { checked: e.target.checked })}
                  className="w-3.5 h-3.5 mt-1 rounded border-border accent-primary shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground truncate" title={item.name}>
                    {item.name}
                  </p>
                  {r?.status === "ready" ? (
                    <>
                    <input
                      type="text"
                      value={r.newName}
                      disabled={applying}
                      onChange={(e) => patchReady(item.id, { newName: e.target.value })}
                      className="mt-1 w-full text-xs px-2 py-1 rounded border border-border bg-background text-foreground outline-none focus:border-primary transition-colors"
                    />
                    {r.duplicate && (
                      <p className="text-[11px] text-muted-foreground/60 mt-0.5">
                        {texts.duplicate}
                      </p>
                    )}
                    </>
                  ) : (
                    <p className="text-[11px] text-muted-foreground/60 mt-0.5">{reason}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            onClick={onClose}
            disabled={applying}
            className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={() => void handleApply()}
            disabled={applying || reading || checkedItems.length === 0}
            className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            {applying
              ? texts.applying
              : texts.apply(checkedItems.length)}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 新しい名前がいまの名前と同じか（空白の違いは見ない） */
function isSameTitle(a: string, b: string): boolean {
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
  return normalize(a) === normalize(b);
}

/**
 * いま入った行（addedId）の新しい名前が、ほかの行と同じなら、両方のチェックを外して duplicate の印を付ける。
 * 一度付けた印は、利用者が名前を直しても外さない（チェックは自分で入れ直せる）。
 */
export function markDuplicates(
  rows: Record<string, RowState>,
  addedId: string,
): Record<string, RowState> {
  const added = rows[addedId];
  if (added?.status !== "ready") return rows;
  const same = Object.entries(rows).filter(
    ([id, r]) => id !== addedId && r.status === "ready" && isSameTitle(r.newName, added.newName),
  );
  if (same.length === 0) return rows;
  const next = { ...rows };
  for (const [id, r] of [[addedId, added] as const, ...same]) {
    if (r.status === "ready") ownSet(next, id, { ...r, checked: false, duplicate: true });
  }
  return next;
}
