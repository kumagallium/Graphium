// 外の AI の改訂案（MCP の propose_note_revision）を、チャットの直しの案と同じ形で本文に重ねる。
//
// - 差分は、案を出した時点・いまの本文・案の 3 つで、本文が変わるたびに作り直す。取り込んだ所は本文と案が
//   同じになって消え、⌘Z で戻せばまた出る。取り込んだかどうかを別に覚えない
// - 案は、全部決めた時点で受け取り待ちから消す（バーを閉じるのを待つと、取り込んだのに残って見える）。
//   バーを閉じる前に ⌘Z で戻したら、案も戻す
// - 取り込んだあとに同じ所を自分で書き足しても、もう一度は聞かない
// - 版を残すのは、この案から最初に取り込むときの 1 回だけ

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { onBodyChange, ReviewSurface, viewOf } from "../ai-assistant/edit-proposal/review/ReviewSurface";
import { isConflictRow } from "../ai-assistant/edit-proposal/review/review-model";
import { stopEditReview } from "../ai-assistant/edit-proposal/review/review-store";
import type { AdoptProposalOutcome } from "../sharing/NoteProposalsPanel";
import { computeProposalDiff, type ProposalDiff } from "../sharing/proposal-diff";
import type { NoteRevisionOffer } from "./offer-file";
import { offerDocs, type AdoptRevisionOfferRequest } from "./offer-docs";
import { editedAfterAdoption, rememberAdopted, type AdoptedItems } from "./adopted-items";
import { inSet, notIn, orphanReferenceRows, referenceRowsFor } from "./reference-rows";
import { buildRevisionRows, type RevisionRows } from "./revision-rows";

export type RevisionReviewSource = {
  offers: NoteRevisionOffer[];
  /** いまの題 */
  title: string;
  /** いま開いているノートの最新本文を組み立てる */
  resolveMine: () => Promise<GraphiumDocument>;
  /** 取り込む前の状態を版に残す */
  keepVersion: () => Promise<boolean>;
  /** 選んだ変更を取り込む（版は残さず、案も消さない） */
  onAdopt: (request: AdoptRevisionOfferRequest) => Promise<AdoptProposalOutcome>;
  /** 全部決めた案を、受け取り待ちから消す（offers にはバーを閉じるまで残す） */
  onSettle: (offer: NoteRevisionOffer) => void | Promise<void>;
  /** 取り込みを元に戻したので、消した案を受け取り待ちに戻す */
  onReopen: (offer: NoteRevisionOffer) => void | Promise<void>;
  /** バーを閉じた（別のノートへ移ったときも） */
  onClose: (offerId: string) => void;
};

/** 決めたこと。やめた分は差分の項目の id で、取り込んだ分は行の id と項目で持つ（表は 1 つの行が中身を変えて何度か出る）。
 * バーを閉じて開き直しても続きから見られるように、画面の外に持つ（保存はしない） */
type Progress = { accepted: Set<string>; adopted: AdoptedItems; declined: Set<string>; versionKept: boolean };
const progressOf = new Map<string, Progress>();
const progress = (offerId: string): Progress => {
  const hit = progressOf.get(offerId) ?? { accepted: new Set(), adopted: new Map(), declined: new Set(), versionKept: false };
  progressOf.set(offerId, hit);
  return hit;
};

/** 本文の側で「やめる」にした差分の項目か（一覧の既定のチェックを外すのに使う） */
export function isDeclinedInBody(offerId: string, diff: ProposalDiff | null, itemId: string): boolean {
  const declined = progressOf.get(offerId)?.declined;
  if (!declined?.size) return false;
  // 足す段の子と表のセルは、本文では親の 1 行にまとめて決めている
  return (
    declined.has(itemId) ||
    !!diff?.blocks.some((c) => declined.has(c.id) && (c.descendantIds?.includes(itemId) || c.cells?.some((cell) => cell.id === itemId)))
  );
}

type Props = {
  editor: any;
  paneEl: HTMLElement | null;
  onStart?: () => void;
  source: RevisionReviewSource;
  offer: NoteRevisionOffer;
  turn: number;
};

const keysOf = (built: RevisionRows) => built.rows.map((r) => `${r.id}|${(built.ids.get(r.id) ?? []).join("|")}`);
const EMPTY: RevisionRows = { rows: [], ids: new Map() };
/** 本文を打っている間は差分を作り直さず、手が止まってから作る（印は本文の動きに合わせてずれる） */
const SETTLE_MS = 150;

export function RevisionReview({ editor, paneEl, onStart, source, offer, turn }: Props) {
  const t = useT();
  const done = progress(offer.id);
  const [model, setModel] = useState<RevisionRows>(EMPTY);
  /** 差分に残っている行（やめたものも含む）。取り込んだあと元に戻した行もここに出る */
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const busyRef = useRef(false);
  // 一覧は数秒おきに読み直されて入れ物が変わる。中身は変わらないので、最初のものを使い続ける
  const [fixedOffer] = useState(offer);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const { title } = source;

  const rowsFor = useCallback(
    (mine: GraphiumDocument) => {
      const docs = offerDocs(fixedOffer, mine);
      const diff = computeProposalDiff({ base: docs.base, mine, theirs: docs.theirs });
      const build = (declined: ReadonlySet<string>) =>
        buildRevisionRows(diff, mine.pages[0]?.blocks ?? [], docs.theirs.pages[0]?.blocks ?? [], t, declined);
      const edited = editedAfterAdoption(diff, done.adopted);
      const built = build(new Set([...done.declined, ...edited]));
      return { diff, theirs: docs.theirs, ...built, open: keysOf(done.declined.size > 0 ? build(edited) : built) };
    },
    [fixedOffer, t, done],
  );

  // ── 本文が変わるたびに、重ねる中身を作り直す ──
  /** いま見せている行を作ったときの差分 */
  const shownRef = useRef<{ diff: ProposalDiff; mine: any[]; theirs: any[] } | null>(null);
  const recompute = useCallback(() => {
    const view = viewOf(editor);
    if (!view || view.isDestroyed || view.composing) return;
    const next = rowsFor({ title, pages: [{ id: "page-1", title, blocks: editor.document }] } as unknown as GraphiumDocument);
    shownRef.current = { diff: next.diff, mine: editor.document, theirs: next.theirs.pages[0]?.blocks ?? [] };
    setOpen(new Set(next.open));
    setModel({ rows: next.rows, ids: next.ids });
    setReady(true);
  }, [editor, rowsFor, title]);

  useEffect(() => {
    recompute();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(recompute, SETTLE_MS);
    };
    const stop = onBodyChange(editor, schedule);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [editor, recompute]);

  const { rows } = model;

  // ── 取り込む ──
  const accept = useCallback(
    async (rowIds: string[]) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setNote("");
      try {
        if (!done.versionKept) {
          // 戻れる版が無いまま本文を変えない
          if (!(await sourceRef.current.keepVersion())) {
            setNote(t("editReview.versionFailed"));
            return;
          }
          done.versionKept = true;
        }
        // 取り込みは本文を丸ごと差し替えるので、組み立てている間に打った分を消さないよう、動いていたら組み立て直す
        let mine: GraphiumDocument | null = null;
        for (let i = 0; i < 3 && !mine; i += 1) {
          // 日本語変換の途中で差し替えると打った字が欠けるので、先に確定させる
          if (viewOf(editor)?.composing) {
            viewOf(editor)?.dom.blur();
            await new Promise((r) => setTimeout(r, 80));
          }
          const before = viewOf(editor)?.state.doc;
          const built = await sourceRef.current.resolveMine();
          const view = viewOf(editor);
          if (view && !view.composing && view.state.doc === before) mine = built;
        }
        if (!mine) {
          setNote(t("editReview.changedMeanwhile"));
          return;
        }
        // 見せたものと、いま取り込むものが同じ行だけを当てる
        const now = rowsFor(mine);
        const shown = new Map(rows.map((r) => [r.id, JSON.stringify(r)]));
        const hits = now.rows.filter((r) => rowIds.includes(r.id) && shown.get(r.id) === JSON.stringify(r));
        const selected = new Set(hits.flatMap((r) => now.ids.get(r.id) ?? []));
        // 番号 [n] のある文を取り込むときは、参考文献の一覧のその行も一緒に入れる
        const along = new Set(referenceRowsFor(now.diff, now.theirs.pages[0]?.blocks ?? [], inSet(selected), { skip: inSet(done.declined) }));
        for (const id of along) selected.add(id);
        const alongRows = now.rows.filter((r) => !hits.includes(r) && (now.ids.get(r.id) ?? []).some((id) => along.has(id)));
        const outcome = selected.size > 0
          ? await sourceRef.current.onAdopt({ offer: fixedOffer, mine, theirs: now.theirs, diff: now.diff, selected })
          : { applied: 0, skipped: [] };
        if (outcome.applied > 0) {
          for (const key of keysOf({ rows: [...hits, ...alongRows], ids: now.ids })) done.accepted.add(key);
          rememberAdopted(done.adopted, now.diff, selected);
        }
        const missed = outcome.applied === 0 ? rowIds.length : rowIds.length - hits.length + outcome.skipped.filter((s) => s !== "multiple-pages").length;
        if (missed > 0) setNote(t("editReview.failed", { count: String(missed) }));
      } catch (err) {
        console.error("改訂案の取り込みに失敗:", err);
        setNote(t("editReview.failed", { count: String(rowIds.length) }));
      } finally {
        busyRef.current = false;
        setBusy(false);
        recompute();
      }
    },
    [editor, rows, rowsFor, recompute, done, fixedOffer, t],
  );
  const decline = useCallback(
    (rowIds: string[]) => {
      if (busyRef.current) return;
      const before = new Set(done.declined);
      for (const id of rowIds.flatMap((r) => model.ids.get(r) ?? [r])) done.declined.add(id);
      // 引く文が無くなった参考文献の行も、一緒にやめる
      const shown = shownRef.current;
      if (shown) {
        for (const id of orphanReferenceRows(shown.diff, shown.mine, shown.theirs, notIn(before), notIn(done.declined))) done.declined.add(id);
      }
      recompute();
    },
    [done, model, recompute],
  );

  // ── 全部決めたら、バーを閉じるのを待たずに案を消す。元に戻したら案も戻す ──
  // 開いた時点で取り込む変更が残っていない案（前に取り込み終えたのに残っていたもの）も、ここで消える
  const taken = [...done.accepted].filter((id) => !open.has(id)).length;
  const settled = ready && !busy && rows.length === 0;
  const settledRef = useRef(false);
  useEffect(() => {
    if (settledRef.current === settled) return;
    settledRef.current = settled;
    void (settled ? sourceRef.current.onSettle(fixedOffer) : sourceRef.current.onReopen(fixedOffer));
  }, [settled, fixedOffer]);
  useEffect(
    () => () => {
      if (settledRef.current) progressOf.delete(fixedOffer.id);
      sourceRef.current.onClose(fixedOffer.id);
    },
    [fixedOffer.id],
  );

  const forcible = useMemo(() => new Set(rows.filter(isConflictRow).map((r) => r.id)), [rows]);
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
      accept={(ids) => void accept(ids)}
      decline={decline}
      doneText={taken > 0 ? t("editReview.doneWithVersion", { count: String(taken) }) : t("editReview.noneApplied")}
      notes={note ? [note] : []}
      closeLabel={rows.length > 0 ? t("editReview.closeRevision") : t("common.close")}
      onClose={stopEditReview}
    />
  );
}
