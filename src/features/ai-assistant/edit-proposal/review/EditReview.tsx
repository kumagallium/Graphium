// AI の直しの案を本文に重ねる画面のまとめ役。本文の上のバーと、本文の中の印（review-plugin）をつなぐ。
//
// 反映・やめる・元に戻すは、チャットのカードと同じ controller に任せる（状態も同じ所に残る）。
// 本文は「反映」を押すまで変わらない。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../../../i18n";
import { ownGet } from "../../../../lib/own-table";
import { applyProposal, canUndo, declineProposal, hasProposalHistory, syncProposalHistory, undoProposal, useEditProposalStatuses } from "../controller";
import { buildReviewModel, canForce, isTextChange, type ReviewModel } from "./review-model";
import { onBodyChange, ReviewSurface, viewOf } from "./ReviewSurface";
import { stopEditReview, useActiveEditReview, type ActiveChatReview } from "./review-store";
import { RevisionReview, type RevisionReviewSource } from "../../../note-revision-offer/RevisionReview";

export type EditReviewProps = {
  /** この画面のエディタ */
  editor: any;
  /** 開いているノート・スキル（controller の docKey と同じ形） */
  docKey: string | null;
  /** 本文をスクロールする枠 */
  paneEl: HTMLElement | null;
  /** 重ね始めたとき（スマホでは、本文を隠しているチャットを閉じる） */
  onStart?: () => void;
  /** 外の AI の改訂案（届くノートだけ） */
  revision?: RevisionReviewSource;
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
        if (viewOf(editor) && !viewOf(editor)?.isDestroyed) syncProposalHistory(docKey, editor.document);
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
  if (!active || !props.editor) return null;
  if (active.kind === "revision") {
    // 案は、宛先のノートを開いている画面にだけ届く
    const offer = props.revision?.offers.find((o) => o.id === active.offerId);
    return offer && props.revision ? <RevisionReview key={offer.id} {...props} source={props.revision} offer={offer} turn={active.turn} /> : null;
  }
  if (!props.docKey || active.docKey !== props.docKey) return null;
  // 案ごとに作り直す（前の案の位置や知らせを持ち越さない）
  return <ActiveEditReview key={active.proposal.id} {...props} active={active} />;
}

const EMPTY: ReviewModel = { rows: [], missing: [] };

function ActiveEditReview({ editor, paneEl, onStart, active }: EditReviewProps & { active: ActiveChatReview }) {
  const t = useT();
  const statuses = useEditProposalStatuses();
  const { proposal, turn } = active;
  const [model, setModel] = useState<ReviewModel>(EMPTY);
  const [forcible, setForcible] = useState<ReadonlySet<string>>(new Set());
  const [ready, setReady] = useState(false);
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
    // compositionend の時点ではまだ変換中の扱いなので、次のコマで読む
    const stop = onBodyChange(editor, schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      stop();
    };
  }, [editor, recompute]);

  const rows = model.rows;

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

  const statusOf = useCallback((id: string) => ownGet(statuses, id) ?? "pending", [statuses]);
  const textChanges = useMemo(() => proposal.changes.filter(isTextChange).map((c) => c.id), [proposal]);
  const applied = textChanges.filter((id) => statusOf(id) === "applied");
  const failed = textChanges.filter((id) => statusOf(id) === "failed").length;
  const waiting = textChanges.some((id) => statusOf(id) === "busy");
  if (!ready) return null;

  return (
    <ReviewSurface
      editor={editor}
      paneEl={paneEl}
      turn={turn}
      onStart={onStart}
      rows={rows}
      forcible={forcible}
      busy={busy}
      accept={accept}
      decline={decline}
      doneText={applied.length > 0 ? t("editReview.done", { count: String(applied.length) }) : t("editReview.noneApplied")}
      onUndo={applied.length > 0 && canUndo(applied) ? () => void run(() => undoProposal(applied)) : undefined}
      notes={[
        waiting ? t("editProposal.statusBusy") : "",
        failed > 0 ? t("editReview.failed", { count: String(failed) }) : "",
        model.missing.length > 0 ? t("editReview.missing", { count: String(model.missing.length) }) : "",
      ].filter(Boolean)}
      closeLabel={t("editReview.close")}
      onClose={stopEditReview}
    />
  );
}
