// 直しの案を本文に重ねる表示の共通部分: 上のバーと、本文の中の印（review-plugin）・前後の移動。
// 何を重ねるか（rows）と、反映・やめるの中身は呼び出し側（チャットの案 EditReview・外の AI の改訂案 RevisionReview）が決める。

import { ChevronDown, ChevronUp, Undo2, X } from "lucide-react";
import type { EditorView } from "prosemirror-view";
import { useEffect, useRef, useState } from "react";
import { useLocaleSubscription, useT } from "../../../../i18n";
import { revealHeading } from "../../../note-toc/headings";
import { isConflictRow, type ReviewRow } from "./review-model";
import { setEditReview } from "./review-plugin";

export type ReviewSurfaceProps = {
  editor: any;
  /** 本文をスクロールする枠 */
  paneEl: HTMLElement | null;
  /** 開き直すたびに変わる番号 */
  turn: number;
  /** 重ね始めたとき（スマホでは、本文を隠しているパネルを閉じる） */
  onStart?: () => void;
  rows: ReviewRow[];
  /** 競合で「AI の案にする」を選べる変更 */
  forcible: ReadonlySet<string>;
  busy: boolean;
  accept: (ids: string[]) => void;
  decline: (ids: string[]) => void;
  /** 全部決めたときに出す文 */
  doneText: string;
  onUndo?: () => void;
  /** 注意（反映できなかった件数など） */
  notes: string[];
  closeLabel: string;
  onClose: () => void;
};

/** 本文の画面。ノートを開いた直後など、まだ付いていない間は null（tiptap は付く前に dom を読むと例外を投げる） */
export function viewOf(editor: any): EditorView | null {
  const view = editor?._tiptapEditor?.view;
  try {
    return view?.dom ? view : null;
  } catch {
    return null;
  }
}

/** 本文が変わったとき・変換が確定したとき・画面が付いたときに呼ぶ */
export function onBodyChange(editor: any, changed: () => void): () => void {
  // editor.onEditorContentChange は解除の関数を返さない（古い状態で描き直す処理が残る）ので、直に購読する
  const tiptap = editor?._tiptapEditor;
  let dom: HTMLElement | undefined;
  const attach = () => {
    dom?.removeEventListener("compositionend", changed);
    dom = viewOf(editor)?.dom;
    dom?.addEventListener("compositionend", changed);
  };
  const mounted = () => {
    attach();
    changed();
  };
  attach();
  tiptap?.on("update", changed);
  tiptap?.on("mount", mounted);
  return () => {
    dom?.removeEventListener("compositionend", changed);
    tiptap?.off("update", changed);
    tiptap?.off("mount", mounted);
  };
}

export function ReviewSurface({ editor, paneEl, turn, onStart, rows, forcible, busy, accept, decline, doneText, onUndo, notes, closeLabel, onClose }: ReviewSurfaceProps) {
  const t = useT();
  const locale = useLocaleSubscription();
  const [activeId, setActiveId] = useState<string | null>(null);

  // ── 選んでいる 1 件。決めたら、同じ場所の次の 1 件へ移る ──
  const lastIndexRef = useRef(0);
  const index = rows.findIndex((r) => r.id === activeId);
  useEffect(() => {
    if (index >= 0) {
      lastIndexRef.current = index;
      return;
    }
    setActiveId(rows[Math.min(lastIndexRef.current, rows.length - 1)]?.id ?? null);
  }, [index, rows]);

  // ── 本文の中の印 ──
  // 印の DOM は使い回されるので、押したときに最新の処理を呼ぶ
  const actionsRef = useRef({ accept, decline });
  actionsRef.current = { accept, decline };
  useEffect(() => {
    const view = viewOf(editor);
    if (!view) return;
    setEditReview(view, {
      rows,
      activeId,
      forcible,
      handlers: { accept: (id) => actionsRef.current.accept([id]), decline: (id) => actionsRef.current.decline([id]) },
    });
    // locale: 言語を切り替えたら文言を描き直す
  }, [editor, rows, activeId, forcible, locale]);
  useEffect(
    () => () => {
      const view = viewOf(editor);
      if (view) setEditReview(view, null);
    },
    [editor],
  );

  // ── 選んだ 1 件を見える所へ ──
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;
  useEffect(() => {
    onStartRef.current?.();
  }, [turn]);
  const activeBlockId = rows.find((r) => r.id === activeId)?.blockId;
  useEffect(() => {
    if (!paneEl || !activeId || !activeBlockId) return;
    revealHeading(editor, activeBlockId);
    const raf = requestAnimationFrame(() => {
      const target = paneEl.querySelector<HTMLElement>(`[data-edit-change="${CSS.escape(activeId)}"]`);
      if (!target) return;
      const box = target.getBoundingClientRect();
      const pane = paneEl.getBoundingClientRect();
      // すでに見えているときは動かさない（上はバーの高さぶん空ける）
      if (box.top >= pane.top + 64 && box.bottom <= pane.bottom - 24) return;
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      paneEl.scrollBy({ top: box.top - pane.top - pane.height / 3, behavior: calm ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(raf);
  }, [editor, paneEl, activeId, activeBlockId, turn]);

  const step = (by: number) => {
    if (rows.length === 0) return;
    setActiveId(rows[(Math.max(index, 0) + by + rows.length) % rows.length].id);
  };

  // ── バー ──
  const plain = rows.filter((r) => !isConflictRow(r)).map((r) => r.id);
  const conflicts = rows.length - plain.length;
  const titleRow = rows.find((r) => r.title);
  const iconClass =
    "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";
  const textClass = "rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50";

  return (
    <div className="gph-edit-bar sticky top-0 z-30 flex justify-center px-3 pt-2" data-test="edit-review-bar">
      <div
        role="toolbar"
        aria-label={t("editReview.aria")}
        className="flex max-w-full items-start gap-1 rounded-lg border border-border bg-popover px-2 py-1 shadow-md"
      >
        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-1">
        <span className="px-1 text-xs text-foreground" aria-live="polite">
          {rows.length > 0
            ? t("editReview.position", { n: String(Math.max(index, 0) + 1), total: String(rows.length) })
            : doneText}
        </span>
        {rows.length > 1 && (
          <>
            <button type="button" className={iconClass} onClick={() => step(-1)} aria-label={t("editReview.prev")} data-tooltip={t("editReview.prev")}>
              <ChevronUp size={14} aria-hidden />
            </button>
            <button type="button" className={iconClass} onClick={() => step(1)} aria-label={t("editReview.next")} data-tooltip={t("editReview.next")}>
              <ChevronDown size={14} aria-hidden />
            </button>
          </>
        )}
        {onUndo && (
          <button type="button" className={`${textClass} inline-flex items-center gap-1`} disabled={busy} onClick={onUndo}>
            <Undo2 size={12} aria-hidden />
            {t("editProposal.undo")}
          </button>
        )}
        {rows.length > 0 && (
          <button type="button" className={textClass} disabled={busy} onClick={() => decline(rows.map((r) => r.id))}>
            {t("editProposal.declineAll")}
          </button>
        )}
        {plain.length > 0 && (
          <button
            type="button"
            className="rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground hover:opacity-90 disabled:opacity-50"
            disabled={busy}
            onClick={() => accept(plain)}
            // 自分でも直した所は、まとめての反映に入れない
            data-tooltip={conflicts > 0 ? t("editReview.applyAllSkips", { count: String(conflicts) }) : undefined}
          >
            {t("editProposal.applyAll", { count: String(plain.length) })}
          </button>
        )}
        {titleRow?.title && (
          <div className={`flex basis-full flex-wrap items-center gap-1 rounded-md px-1 pb-0.5 text-xs ${titleRow.id === activeId ? "bg-muted" : ""}`} data-test="edit-review-title">
            <span className="text-muted-foreground">{t("editReview.title")}</span>
            <span className="min-w-0 break-words">
              <span role="deletion" className="gph-edit-del">{titleRow.title.before}</span>{" "}
              <span role="insertion" className="gph-edit-add">{titleRow.title.after}</span>
            </span>
            {isConflictRow(titleRow) ? (
              <>
                <button type="button" className={textClass} disabled={busy} onClick={() => decline([titleRow.id])}>{t("editReview.keepMine")}</button>
                <button type="button" className={textClass} disabled={busy} onClick={() => accept([titleRow.id])}>{t("editReview.useAi")}</button>
              </>
            ) : (
              <>
                <button type="button" className={iconClass} disabled={busy} onClick={() => accept([titleRow.id])} aria-label={t("editReview.accept")} data-tooltip={t("editReview.accept")}>✓</button>
                <button type="button" className={iconClass} disabled={busy} onClick={() => decline([titleRow.id])} aria-label={t("editReview.decline")} data-tooltip={t("editReview.decline")}>×</button>
              </>
            )}
          </div>
        )}
        {notes.length > 0 && (
          <p className="basis-full px-1 pb-0.5 text-xs text-amber-700 dark:text-amber-400" role="status">{notes.join(" ")}</p>
        )}
        </div>
        <button type="button" className={`${iconClass} shrink-0`} onClick={onClose} aria-label={closeLabel} data-tooltip={closeLabel}>
          <X size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
