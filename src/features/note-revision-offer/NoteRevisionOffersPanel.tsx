// ノート編集画面の右パネル「AI の改訂案」の中身。
//
// 外の AI（Claude など）が MCP の propose_note_revision で出した、このノートを直す案を読み、
// 選んだ変更だけを取り込む。ノートが変わるのは「取り込む」を押したときだけ。
//
// 差分と取り込みは「変更の提案」（sharing/）の部品をそのまま使う:
//   base   = 案を出した時点のノート（案のファイルに入っている）
//   mine   = いま開いているノートの最新本文（呼び出し側の resolveMine）
//   theirs = 案（直しを当てた後のノート）
// 3 者で比べるので、案を出した後にこのノートで書き換えたところは「このノート」の変更として
// 取り込みの候補から外れ、上書きされない。
//
// 取り込みそのもの（版を残す → 適用 → エディタ反映 → 来歴 → 保存）は呼び出し側（note-app）の onAdopt。

import { revealStepTable } from "../../blocks/step/reveal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { useT } from "../../i18n";
import { cn } from "../../lib/utils";
import type { GraphiumDocument } from "../../lib/document-types";
import { ProposalDiffPanel, ProposalDiffTextContext } from "../sharing/ProposalDiffPanel";
import { computeProposalDiff, summarizeProposalDiff, type ProposalDiff } from "../sharing/proposal-diff";
import { countSelected, defaultProposalSelection, toggleProposalSelection } from "../sharing/proposal-selection";
import type { AdoptProposalOutcome } from "../sharing/NoteProposalsPanel";
import { inSet, orphanReferenceRows, referenceRowsFor } from "./reference-rows";
import { offerDocs, type AdoptRevisionOfferRequest } from "./offer-docs";
import type { NoteRevisionOffer } from "./offer-file";
import { isDeclinedInBody } from "./RevisionReview";

export type NoteRevisionOffersPanelProps = {
  /** このノート宛ての案（新しい順） */
  offers: NoteRevisionOffer[];
  /** いま開いているノートの最新本文を組み立てる（note-app の buildDocument） */
  resolveMine: () => Promise<GraphiumDocument>;
  /** 選んだ変更を取り込む */
  onAdopt: (request: AdoptRevisionOfferRequest) => Promise<AdoptProposalOutcome>;
  /** 案を見送る（受け取り待ちから消す） */
  onDismiss: (offerId: string) => void | Promise<void>;
  /** 差分項目のクリックで本文の該当ブロックをハイライトする */
  onHighlightBlock?: (blockId: string | null) => void;
  /**
   * 案を本文に重ねて見せる。渡すと、案を開いたときに重ね、変更の一覧は「ここで一覧を見る」で開く形にする。
   * 渡さないと一覧をそのまま出す
   */
  onReviewInBody?: (offerId: string) => void;
  /** 案を開いたら、押さなくても本文に重ねる（既定はする） */
  autoReview?: boolean;
};

/**
 * 案を出したあとに、このノートが変わったか。差分の中に「このノートだけ」「両方」で変わった項目があれば変わっている
 */
export function isStaleOffer(diff: ProposalDiff | null | undefined): boolean {
  if (!diff) return false;
  const touched = (by: string) => by === "mine" || by === "both";
  if (diff.title && touched(diff.title.by)) return true;
  return diff.blocks.some((c) => touched(c.by) || (c.cells ?? []).some((cell) => touched(cell.by)));
}

function formatDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "" : at.toLocaleString();
}

function scrollToBlock(blockId: string): void {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(blockId)) return;
  const el = document.querySelector(`[data-id="${blockId}"][data-node-type="blockOuter"]`) as HTMLElement | null;
  revealStepTable(el);
  el?.scrollIntoView({ behavior: "smooth", block: "center" });
}

/** 一覧に出す「何を直す案か」（置き換え 2・追加 1 など） */
function useSummaryText(): (offer: NoteRevisionOffer) => string {
  const t = useT();
  return (offer) => {
    const parts: string[] = [];
    const s = offer.summary;
    if (s.replaced) parts.push(t("aiRevision.summary.replaced", { count: String(s.replaced) }));
    if (s.inserted) parts.push(t("aiRevision.summary.inserted", { count: String(s.inserted) }));
    if (s.deleted) parts.push(t("aiRevision.summary.deleted", { count: String(s.deleted) }));
    if (s.titleChanged) parts.push(t("aiRevision.summary.title"));
    return parts.join(" · ");
  };
}

function fromLabel(offer: NoteRevisionOffer): string {
  return offer.model ? `${offer.client} / ${offer.model}` : offer.client;
}

/** ヘッダーの「AI の改訂案 N」。押すと右パネルが開く */
export function NoteRevisionOffersBadge({ count, onClick }: { count: number; onClick?: () => void }) {
  const t = useT();
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      data-tooltip={t("aiRevision.badgeHint")}
      data-testid="note-ai-revisions-badge"
      className="text-[10px] px-1.5 py-0.5 rounded-md shrink-0 inline-flex items-center gap-1 transition-colors bg-primary/15 text-primary font-semibold cursor-pointer"
    >
      <Sparkles size={10} />
      {t("aiRevision.countLabel", { count: String(count) })}
    </button>
  );
}

export function NoteRevisionOffersPanel({ offers, resolveMine, onAdopt, onDismiss, onHighlightBlock, onReviewInBody, autoReview = true }: NoteRevisionOffersPanelProps) {
  const t = useT();
  const summaryText = useSummaryText();
  const [openId, setOpenId] = useState<string | null>(null);
  // 1 件だけなら一覧を挟まずに開く
  const current = offers.find((o) => o.id === openId) ?? (offers.length === 1 ? offers[0] : null);

  if (current) {
    return (
      <OfferDetail
        key={current.id}
        offer={current}
        resolveMine={resolveMine}
        onAdopt={onAdopt}
        onDismiss={onDismiss}
        onHighlightBlock={onHighlightBlock}
        onReviewInBody={onReviewInBody}
        autoReview={autoReview}
        onBack={offers.length > 1 ? () => setOpenId(null) : undefined}
      />
    );
  }

  if (offers.length === 0) {
    return (
      <div className="flex-1 overflow-auto px-4 py-6 text-xs text-muted-foreground leading-relaxed" data-testid="note-ai-revisions-empty">
        {t("aiRevision.empty")}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto px-3 py-3 space-y-2" data-testid="note-ai-revisions-panel">
      <p className="text-[11px] text-muted-foreground leading-relaxed px-1">{t("aiRevision.listHint")}</p>
      <ul className="space-y-1.5">
        {offers.map((offer) => (
          <li key={offer.id}>
            <button
              type="button"
              onClick={() => setOpenId(offer.id)}
              className="w-full text-left rounded-md border border-border bg-background px-3 py-2 space-y-1 hover:border-primary/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1.5">
                <Sparkles size={12} className="text-primary shrink-0" />
                <span className="text-xs font-medium text-foreground truncate">{fromLabel(offer)}</span>
              </div>
              <div className="text-[10px] text-muted-foreground">
                {formatDate(offer.offeredAt)}
                {summaryText(offer) && ` · ${summaryText(offer)}`}
              </div>
              {offer.reason && (
                <p className="text-[11px] text-muted-foreground whitespace-pre-wrap break-words">{offer.reason}</p>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OfferDetail({
  offer,
  resolveMine,
  onAdopt,
  onDismiss,
  onHighlightBlock,
  onReviewInBody,
  autoReview,
  onBack,
}: {
  offer: NoteRevisionOffer;
  resolveMine: () => Promise<GraphiumDocument>;
  onAdopt: (request: AdoptRevisionOfferRequest) => Promise<AdoptProposalOutcome>;
  onDismiss: (offerId: string) => void | Promise<void>;
  onHighlightBlock?: (blockId: string | null) => void;
  onReviewInBody?: (offerId: string) => void;
  autoReview: boolean;
  onBack?: () => void;
}) {
  const t = useT();
  const summaryText = useSummaryText();

  // 案を開いたら、そのまま本文に重ねて見せる。一覧は、まとめて見比べたいときに開く
  const [listOpen, setListOpen] = useState(!onReviewInBody);
  const reviewRef = useRef(onReviewInBody);
  reviewRef.current = autoReview ? onReviewInBody : undefined;
  useEffect(() => {
    reviewRef.current?.(offer.id);
  }, [offer.id]);

  // 比べる元（mine）はいま開いているノートの最新本文。一覧を開くたびに読み直す（本文の側で取り込んだ分を反映する）
  const [mine, setMine] = useState<GraphiumDocument | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  const resolveMineRef = useRef(resolveMine);
  resolveMineRef.current = resolveMine;
  useEffect(() => {
    if (!listOpen) return;
    let live = true;
    void resolveMineRef
      .current()
      .then((doc) => {
        if (live) setMine(doc);
      })
      .catch((e: unknown) => {
        if (live) setMineError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [offer.id, listOpen]);

  const docs = useMemo(() => (mine ? offerDocs(offer, mine) : null), [mine, offer]);
  const diff = useMemo(() => (docs && mine ? computeProposalDiff({ base: docs.base, mine, theirs: docs.theirs }) : null), [docs, mine]);
  const summary = useMemo(() => (diff ? summarizeProposalDiff(diff) : null), [diff]);

  // 既定の選択は差分が出たときに入れる（レンダー中に戻す。チェックが一瞬外れて見えないように）
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [selectionFor, setSelectionFor] = useState<typeof diff>(null);
  if (selectionFor !== diff) {
    setSelectionFor(diff);
    // 同じ表を直す案が重なったとき、行・列の足し引きは既定で選ばない（表が二重にならないように）
    // 本文の側で × を押した変更は、チェックを外しておく
    const initial = new Set(
      [...defaultProposalSelection(diff, { holdTableStructureOnConflict: true })].filter((id) => !isDeclinedInBody(offer.id, diff, id)),
    );
    // 既定で選ばない直しだけが引いている参考文献の行も、選ばない
    if (diff && docs && mine) {
      for (const row of orphanReferenceRows(diff, mine.pages[0]?.blocks ?? [], docs.theirs.pages[0]?.blocks ?? [], () => true, inSet(initial))) initial.delete(row);
    }
    setSelected(initial);
  }
  const handleToggle = useCallback(
    (id: string) =>
      setSelected((prev) => {
        if (!diff || !docs || !mine) return prev;
        const next = toggleProposalSelection(diff, prev, id);
        const theirs = docs.theirs.pages[0]?.blocks ?? [];
        // 番号 [n] のある文と、参考文献の一覧のその行は、一緒に入れて一緒に外す
        for (const row of referenceRowsFor(diff, theirs, inSet(next), { was: inSet(prev) })) next.add(row);
        for (const row of orphanReferenceRows(diff, mine.pages[0]?.blocks ?? [], theirs, inSet(prev), inSet(next))) next.delete(row);
        return next;
      }),
    [diff, docs, mine],
  );
  const selectedCount = countSelected(diff, selected);
  // 案を出したあとにノートが変わったか（ほかの案の取り込み・利用者の編集）。変わった場所が差分に「このノート」側として出る
  const stale = useMemo(() => isStaleOffer(diff), [diff]);

  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<AdoptProposalOutcome | null>(null);
  /** 差分を見ている間にノートが書き換わったので、差分を作り直した */
  const [refreshed, setRefreshed] = useState(false);
  const handleAdopt = useCallback(async () => {
    if (!diff || !mine || !docs || selectedCount === 0) return;
    setBusy(true);
    try {
      // 取り込みは本文を丸ごと差し替えるので、差分を作ったあとにノートで書いた分を消さないよう、
      // 押した時点のノートを読み直す。変わっていたら差分を作り直して、もう一度確かめてもらう
      const latest = await resolveMineRef.current();
      if (JSON.stringify(latest.pages?.[0]?.blocks ?? []) !== JSON.stringify(mine.pages?.[0]?.blocks ?? []) || latest.title !== mine.title) {
        setMine(latest);
        setRefreshed(true);
        return;
      }
      setRefreshed(false);
      const result = await onAdopt({ offer, mine, theirs: docs.theirs, diff, selected: new Set(selected) });
      setOutcome(result);
    } finally {
      setBusy(false);
    }
  }, [diff, mine, docs, selectedCount, onAdopt, offer, selected]);

  // 差分の部品の文言を、AI の改訂案の言い方に差し替える
  const texts = useMemo(
    () => ({
      "proposal.diff.withBase": t("aiRevision.diff.withBase"),
      "proposal.adopt.selectHint": t("aiRevision.selectHint"),
      "proposal.diff.base": t("aiRevision.diff.base"),
      "proposal.diff.before": t("aiRevision.diff.before"),
      "proposal.diff.after": t("aiRevision.diff.after"),
      "proposal.diff.empty": t("aiRevision.diff.empty"),
      "proposal.diff.by.theirs": t("aiRevision.diff.by.theirs"),
      "proposal.diff.by.mine": t("aiRevision.diff.by.mine"),
      "proposal.diff.by.theirsHint": t("aiRevision.diff.by.theirsHint"),
      "proposal.diff.by.mineHint": t("aiRevision.diff.by.mineHint"),
      "proposal.diff.by.bothHint": t("aiRevision.diff.by.bothHint"),
      // このノートで変えた所。差分は案の側から見た向きなので、足した・消したを逆にする
      "proposal.diff.kindMine.added": t("proposal.diff.kind.removed"),
      "proposal.diff.kindMine.removed": t("proposal.diff.kind.added"),
      "proposal.diff.kindMine.modified": t("proposal.diff.kind.modified"),
      "proposal.diff.kindMine.moved": t("proposal.diff.kind.moved"),
      "proposal.diff.kindMine.table": t("proposal.diff.kind.table"),
      "proposal.diff.cellMine.rowAdded": t("proposal.diff.cell.rowRemoved"),
      "proposal.diff.cellMine.rowRemoved": t("proposal.diff.cell.rowAdded"),
      "proposal.diff.cellMine.columnAdded": t("proposal.diff.cell.columnRemoved"),
      "proposal.diff.cellMine.columnRemoved": t("proposal.diff.cell.columnAdded"),
    }),
    [t],
  );

  return (
    <div className="flex flex-col h-full" data-testid="note-ai-revision-detail">
      <div className="px-3 py-2 border-b border-border flex items-center gap-2 shrink-0">
        {onBack && (
          <button type="button" onClick={onBack} className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer shrink-0">
            ← {t("proposal.adopt.back")}
          </button>
        )}
        <Sparkles size={12} className="text-primary shrink-0" />
        <span className="text-xs font-medium text-foreground truncate">{fromLabel(offer)}</span>
        <span className="ml-auto text-[10px] text-muted-foreground shrink-0">{formatDate(offer.offeredAt)}</span>
      </div>

      {(offer.reason || summaryText(offer)) && (
        <div className="px-4 pt-2 space-y-0.5 shrink-0">
          {offer.reason && <p className="text-[11px] text-foreground whitespace-pre-wrap break-words">{offer.reason}</p>}
          {summaryText(offer) && <p className="text-[10px] text-muted-foreground">{summaryText(offer)}</p>}
        </div>
      )}

      {onReviewInBody && (
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3 shrink-0">
          <button
            type="button"
            className="rounded-md bg-primary px-2.5 py-1 text-xs text-primary-foreground hover:opacity-90"
            onClick={() => onReviewInBody(offer.id)}
            data-testid="note-ai-revision-review"
          >
            {t("editReview.open")}
          </button>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
            onClick={() => setListOpen((v) => !v)}
            aria-expanded={listOpen}
            data-testid="note-ai-revision-list-toggle"
          >
            {t(listOpen ? "editReview.hideList" : "editReview.showList")}
          </button>
        </div>
      )}

      {listOpen ? (
      <ProposalDiffTextContext.Provider value={texts}>
        <ProposalDiffPanel
          diff={diff}
          summary={summary}
          hasBase
          loading={!mine && !mineError}
          error={mineError}
          onJumpToBlock={
            onHighlightBlock
              ? (blockId) => {
                  onHighlightBlock(blockId);
                  scrollToBlock(blockId);
                }
              : undefined
          }
          selectable
          selected={selected}
          onToggleSelect={handleToggle}
        />
      </ProposalDiffTextContext.Provider>
      ) : (
        <div className="flex-1" />
      )}

      <div className="px-3 py-2 border-t border-border shrink-0 space-y-1.5">
        {listOpen && stale && (
          <p className="text-[10px] text-amber-700 dark:text-amber-400" data-testid="note-ai-revision-stale">
            {t("aiRevision.staleHint")}
          </p>
        )}
        {refreshed && (
          <p className="text-[10px] text-amber-700 dark:text-amber-400" data-testid="note-ai-revision-refreshed">
            {t("aiRevision.refreshedHint")}
          </p>
        )}
        {outcome && outcome.skipped.length > 0 && (
          <p className="text-[10px] text-amber-700 dark:text-amber-400">
            {t("proposal.adopt.skipped", { count: String(outcome.skipped.length) })}
          </p>
        )}
        {listOpen && <button
          type="button"
          onClick={() => void handleAdopt()}
          disabled={busy || selectedCount === 0 || !mine}
          data-testid="note-ai-revision-adopt"
          className="w-full px-3 py-1.5 text-xs font-semibold rounded-md border border-primary bg-primary/5 text-primary hover:bg-primary/10 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
        >
          {busy ? t("proposal.adopt.running") : t("proposal.adopt.submit", { count: String(selectedCount) })}
        </button>}
        <button
          type="button"
          onClick={() => void onDismiss(offer.id)}
          disabled={busy}
          data-testid="note-ai-revision-dismiss"
          className={cn(
            "w-full px-3 py-1 text-[11px] rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer",
            "disabled:opacity-50 disabled:cursor-default",
          )}
        >
          {t("aiRevision.dismiss")}
        </button>
      </div>
    </div>
  );
}
