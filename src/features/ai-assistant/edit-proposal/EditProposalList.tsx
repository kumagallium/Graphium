// 回答の下に修正案のカードを並べる（ChatBubble から使う。ノートの横のチャット・単独のチャット共通）
// 状態は controller の appData から読み、反映・やめる・元に戻すも controller に任せる。

import { useEffect, useState } from "react";
import type { ChatEditProposal } from "../../../lib/document-types";
import { chartCardTables, newChartConfigOf, type ChartCardTable } from "./chart-style";
import {
  applyProposal,
  canUndo,
  declineProposal,
  isEditTargetOpen,
  openEditTarget,
  readTargetBlocks,
  setEditedAfter,
  undoProposal,
  useEditedAfters,
  useEditProposalStatuses,
} from "./controller";
import { EditProposalCard } from "./EditProposalCard";
import { startEditReview } from "./review/review-store";
import { ownGet } from "../../../lib/own-table";

/** 案の中のチャートの設定（新しいチャート・見た目の変更）。図を描く表を集めるのに使う */
function chartConfigsOf(p: ChatEditProposal): string[] {
  const out: string[] = [];
  for (const c of p.changes) {
    if (c.op === "chart" && typeof c.after === "string") out.push(c.after);
    if (c.op === "block") {
      const raw = newChartConfigOf(c.after);
      if (raw !== null) out.push(raw);
    }
  }
  return out;
}

/**
 * チャートの案を実物の図で描くための表を、対象の文書から読む（チャートの案が無ければ読まない）。
 * 読めなかったときは空（カードは文字の要約だけになる）
 */
function useChartCardTables(proposal: ChatEditProposal): ChartCardTable[] {
  const configs = chartConfigsOf(proposal);
  const key = configs.length > 0 ? `${proposal.target.kind}:${proposal.target.id}:${configs.join("\n")}` : "";
  const [tables, setTables] = useState<ChartCardTable[]>([]);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    readTargetBlocks(proposal.target)
      .then((blocks) => {
        if (alive && blocks) setTables(chartCardTables(blocks, configs));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // key に対象と設定が入っている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return tables;
}

export function EditProposalList({
  proposals,
  onOpenNote,
  received,
}: {
  proposals: ChatEditProposal[];
  /** ノートを開く（チャットの本文中のリンクと同じ開き方＝サイドピーク）。無ければ全画面で開く */
  onOpenNote?: (noteId: string) => void;
  /** 外の AI から届いた案 */
  received?: boolean;
}) {
  const statuses = useEditProposalStatuses();
  const [busy, setBusy] = useState<string | null>(null);
  // チャートの案で利用者が選び直した after（変更 ID → after）。controller が appData に残し、反映もこれを使う
  const overrides = useEditedAfters();

  const run = async (proposalId: string, fn: () => Promise<unknown>) => {
    setBusy(proposalId);
    try {
      await fn();
    } catch (err) {
      console.error("修正案の操作に失敗:", err);
    } finally {
      setBusy(null);
    }
  };

  return (
    // チャットのメッセージ列は items-start の flex 列。幅を指定しないと中身なり（長い式の 1 行）に広がり、
    // チャット全体が横にはみ出す。列の幅に収める
    <div className="mt-2 w-full min-w-0 space-y-2">
      {proposals.map((p) => {
        const appliedIds = p.changes.filter((c) => ownGet(statuses, c.id) === "applied").map((c) => c.id);
        return (
          <ProposalWithChart
            key={p.id}
            proposal={p}
            received={received}
            statuses={statuses}
            busy={busy === p.id}
            afterOverrides={overrides}
            onEditAfter={setEditedAfter}
            onApply={(ids) => void run(p.id, () => applyProposal(p, ids))}
            onDecline={(ids) => declineProposal(ids)}
            onUndo={appliedIds.length > 0 && canUndo(appliedIds) ? (ids) => void run(p.id, () => undoProposal(ids)) : undefined}
            onReviewInBody={() => {
              startEditReview(p);
              // 開いていないノート・スキルは、開いてから重ねる
              if (!isEditTargetOpen(p.target)) openEditTarget(p.target);
            }}
            onOpenTarget={() =>
              p.target.kind === "note" && onOpenNote ? onOpenNote(p.target.id) : openEditTarget(p.target)
            }
          />
        );
      })}
    </div>
  );
}

/** 案 1 枚。チャートの案があれば、図を描く表を読んでカードに渡す */
function ProposalWithChart(props: Omit<React.ComponentProps<typeof EditProposalCard>, "chartTables">) {
  const chartTables = useChartCardTables(props.proposal);
  return <EditProposalCard {...props} chartTables={chartTables} />;
}
