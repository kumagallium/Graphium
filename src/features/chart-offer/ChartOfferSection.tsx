// 取り込みの画面の「届いたチャートの案」区画。外の AI（Claude など）が MCP の画面から送ったチャートの案を、
// チャットのチャートの案と同じカード（実物の図・図の型と列の選び直し・反映・見送る）で並べる。
//
// 反映・やめるは edit-proposal の controller が行い、状態もそこに残る。決着した案は受け取り待ちから片付けるが、
// この画面を開いている間はカードを残して、反映済み・やめたを見せる（すぐ消えると、何が起きたか分からない）。

import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3 } from "lucide-react";
import { useT } from "@/i18n";
import { EditProposalList } from "../ai-assistant/edit-proposal/EditProposalList";
import { useEditProposalStatuses } from "../ai-assistant/edit-proposal/controller";
import { proposalFromChartOffer } from "./use-chart-offers";
import type { ChartOffer } from "./offer-file";
import { ownGet } from "../../lib/own-table";

export type ChartOfferSectionProps = {
  offers: ChartOffer[];
  /** 反映した・やめた案を受け取り待ちから片付ける */
  onSettled: (id: string) => void;
  /** ノートを開く */
  onOpenNote?: (noteId: string) => void;
  /** 承認されないまま消えるまでの日数（説明の文に出す） */
  expireDays: number;
};

export function ChartOfferSection({ offers, onSettled, onOpenNote, expireDays }: ChartOfferSectionProps) {
  const t = useT();
  const statuses = useEditProposalStatuses();
  // この画面を開いている間に決着した案（一覧から外れても、カードは残す）
  const [kept, setKept] = useState<ChartOffer[]>([]);
  const settledRef = useRef(new Set<string>());
  useEffect(() => {
    for (const o of offers) {
      const s = ownGet(statuses, o.id)!;
      if ((s === "applied" || s === "declined") && !settledRef.current.has(o.id)) {
        settledRef.current.add(o.id);
        setKept((prev) => [...prev, o]);
        onSettled(o.id);
      }
    }
  }, [offers, statuses, onSettled]);
  const shown = useMemo(() => {
    const ids = new Set(offers.map((o) => o.id));
    return [...offers, ...kept.filter((o) => !ids.has(o.id))];
  }, [offers, kept]);
  const proposals = useMemo(
    () => shown.map((o) => proposalFromChartOffer(o, t("chartOffer.from", { client: o.client || "AI" }))),
    [shown, t],
  );
  if (shown.length === 0) return null;
  const pending = offers.filter((o) => !settledRef.current.has(o.id)).length;
  return (
    <section aria-labelledby="chart-offer-heading" className="flex flex-col gap-2" data-testid="chart-offer-section">
      <div className="flex items-center gap-2">
        <BarChart3 size={14} className="text-primary shrink-0" />
        <h3 id="chart-offer-heading" className="flex-1 min-w-0 text-sm font-medium text-foreground">
          {t("chartOffer.section.title", { count: String(pending) })}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">{t("chartOffer.section.rule", { days: String(expireDays) })}</p>
      <EditProposalList proposals={proposals} onOpenNote={onOpenNote} received />
    </section>
  );
}
