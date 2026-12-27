// AI の直しの案を本文に重ねる画面のまとめ役。本文の上のバーと、本文の中の印（review-plugin）をつなぐ。
//
// 反映・やめる・元に戻すは、チャットのカードと同じ controller に任せる（状態も同じ所に残る）。
// 本文は「反映」を押すまで変わらない。

import { ChevronDown, ChevronUp, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocaleSubscription, useT } from "../../../../i18n";
import { ownGet } from "../../../../lib/own-table";
import { revealHeading } from "../../../note-toc/headings";
import { applyProposal, canUndo, declineProposal, hasProposalHistory, syncProposalHistory, undoProposal, useEditProposalStatuses } from "../controller";
import { buildReviewModel, canForce, isTextChange, type ReviewModel } from "./review-model";
import { setEditReview } from "./review-plugin";
import { stopEditReview, useActiveEditReview, type ActiveReview } from "./review-store";

export type EditReviewProps = {
  /** この画面のエディタ */
  editor: any;
  /** 開いているノート・スキル（controller の docKey と同じ形） */
  docKey: string | null;
  /** 本文をスクロールする枠 */
  paneEl: HTMLElement | null;
  /** 重ね始めたとき（スマホでは、本文を隠しているチャットを閉じる） */
  onStart?: () => void;
};

/**
 * エディタの ⌘Z・やり直しに、反映したかどうかの状態を合わせる。バーを閉じていても、カードの一覧から
 * 反映したときも追う。本文の書き出しは重いので、反映の控えがあるときだけ、入力の手が止まってから見る
 */
function useProposalHistorySync(editor: any, docKey: string | null) {
  useEffect(() => {
    const tiptap = editor?._tiptapEditor;
    if (!tiptap || !docKey) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!hasProposalHistory(docKey)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!viewOf(editor)?.isDestroyed) syncProposalHistory(docKey, editor.document);
      }, 120);
    };
    tiptap.on("update", schedule);
    return () => {
      clearTimeout(timer);
      tiptap.off("update", schedule);
    };
  }, [editor, docKey]);
}

export function EditReview(props: EditReviewProps) {
  useProposalHistorySync(props.editor, props.docKey);
  const active = useActiveEditReview();
  if (!active || !props.editor || !props.docKey || active.docKey !== props.docKey) return null;
  // 案ごとに作り直す（前の案の位置や知らせを持ち越さない）
  return <ActiveEditReview key={active.proposal.id} {...props} active={active} />;
}

const viewOf = (editor: any) => editor?._tiptapEditor?.view ?? null;
const EMPTY: ReviewModel = { rows: [], missing: [] };

function ActiveEditReview({ editor, paneEl, onStart, active }: EditReviewProps & { active: ActiveReview }) {
  const t = useT();
  const locale = useLocaleSubscription();
  const statuses = useEditProposalStatuses();
  const { proposal, turn } = active;
  const [model, setModel] = useState<ReviewModel>(EMPTY);
  const [forcible, setForcible] = useState<ReadonlySet<string>>(new Set());
  const [ready, setReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // ── 本文が変わるたびに、重ねる中身を作り直す ──
  // 変換中（IME）は作り直さない。確定したら追いつく
  const recompute = useCallback(() => {
    const view = viewOf(editor);
    if (!view || view.isDestroyed || view.composing) return;
    const blocks = editor.document;
    const next = buildReviewModel(blocks, proposal, (id) => {
      const s = ownGet(statuses, id) ?? "pending";
      return s === "pending" || s === "busy" || s === "stale";
    });
    setModel(next);
    setForcible(new Set(next.rows.filter((r) => r.mode === "conflict" && canForce(blocks, r)).map((r) => r.id)));
    setReady(true);
  }, [editor, proposal, statuses]);

  useEffect(() => {
    recompute();
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        recompute();
      });
    };
    // editor.onEditorContentChange は解除の関数を返さない（古い状態で描き直す処理が残る）ので、直に購読する
    const tiptap = editor._tiptapEditor;
    tiptap?.on("update", schedule);
    const dom: HTMLElement | undefined = viewOf(editor)?.dom;
    // compositionend の時点ではまだ変換中の扱いなので、次のコマで読む
    dom?.addEventListener("compositionend", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      tiptap?.off("update", schedule);
      dom?.removeEventListener("compositionend", schedule);
    };
  }, [editor, recompute]);

  // ── 選んでいる 1 件。決めたら、同じ場所の次の 1 件へ移る ──
  const rows = model.rows;
  const lastIndexRef = useRef(0);
  const index = rows.findIndex((r) => r.id === activeId);
  useEffect(() => {
    if (index >= 0) {
      lastIndexRef.current = index;
      return;
    }
    setActiveId(rows[Math.min(lastIndexRef.current, rows.length - 1)]?.id ?? null);
  }, [index, rows]);

  // ── 反映・やめる ──
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      console.error("修正案の操作に失敗:", err);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);
  // 画面に出ている本文（seen）と照らして当てる。押す間際に本文が変わっていれば当たらず、競合として出し直す
  const accept = useCallback(
    (ids: string[]) => {
      const seen: Record<string, string> = {};
      for (const r of rows) if (ids.includes(r.id)) seen[r.id] = r.seen;
      void run(() => applyProposal(proposal, ids, { seen }));
    },
    [proposal, rows, run],
  );
  const decline = useCallback((ids: string[]) => {
    if (!busyRef.current) declineProposal(ids);
  }, []);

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
  const statusOf = useCallback((id: string) => ownGet(statuses, id) ?? "pending", [statuses]);
  const textChanges = useMemo(() => proposal.changes.filter(isTextChange).map((c) => c.id), [proposal]);
  const applied = textChanges.filter((id) => statusOf(id) === "applied");
  const failed = textChanges.filter((id) => statusOf(id) === "failed").length;
  const waiting = textChanges.some((id) => statusOf(id) === "busy");
  const plain = rows.filter((r) => r.mode !== "conflict").map((r) => r.id);
  const conflicts = rows.length - plain.length;
  if (!ready) return null;

  const notes = [
    waiting ? t("editProposal.statusBusy") : "",
    failed > 0 ? t("editReview.failed", { count: String(failed) }) : "",
    model.missing.length > 0 ? t("editReview.missing", { count: String(model.missing.length) }) : "",
  ].filter(Boolean);
  const iconClass =
    "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";
  const textClass = "rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50";

  return (
    <div className="gph-edit-bar sticky top-0 z-30 flex justify-center px-3 pt-2" data-test="edit-review-bar">
      <div
        role="toolbar"
        aria-label={t("editReview.aria")}
        className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-popover px-2 py-1 shadow-md"
      >
        <span className="px-1 text-xs text-foreground" aria-live="polite">
          {rows.length > 0
            ? t("editReview.position", { n: String(Math.max(index, 0) + 1), total: String(rows.length) })
            : applied.length > 0
              ? t("editReview.done", { count: String(applied.length) })
              : t("editReview.noneApplied")}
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
        {applied.length > 0 && canUndo(applied) && (
          <button type="button" className={`${textClass} inline-flex items-center gap-1`} disabled={busy} onClick={() => void run(() => undoProposal(applied))}>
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
        <button type="button" className={iconClass} onClick={stopEditReview} aria-label={t("editReview.close")} data-tooltip={t("editReview.close")}>
          <X size={14} aria-hidden />
        </button>
        {notes.length > 0 && (
          <p className="basis-full px-1 pb-0.5 text-xs text-amber-700 dark:text-amber-400" role="status">{notes.join(" ")}</p>
        )}
      </div>
    </div>
  );
}
