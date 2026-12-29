// チャットの回答の下に出す「修正案」のカード
//
// AI が書き換えの道具（propose_edit）を呼ぶと、その場では書き換えず、回答の下に
// ブロックごとの前後の差分を並べる。利用者が「反映」を押したときだけ保存する。
// - 1 枚 = 1 つの対象（ノート・スキル）。中に変更（置き換え・追加・削除）を並べる
// - チャートの見た目の提案（op: "chart"）は、前後の本文ではなく「変わる点」の箇条を出す。
//   列の割り当てが変わるものは別枠で目立たせる（値はすべてテキストとして描く）
// - 計算ブロックの案（新しい計算ブロック・既存の式の書き直し、op: "block" / "calc"）は、式をそのまま等幅で出す
// - 状態: 未決 → 反映済み / やめた / 古い（案を出した後に本文が変わった）/ 失敗
// - 「すべて反映」は未決の変更だけをまとめて反映する
// - チャートの案（新しいチャート・見た目の変更）は、表のデータが渡されていれば実物の図を出し、
//   未決のあいだは図の型と X・Y の列をその場で選び直せる（細かな調整は反映したあとノートで）。
//   選び直した内容は呼び出し側が持ち、反映のときに案の after として渡す（反映の検証はそのまま通る）

import { Check, FileText, Sparkles, Undo2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useT } from "../../../i18n";
import type { ChatEditChange, ChatEditProposal } from "../../../lib/document-types";
import { parseChartBlockConfig, serializeChartBlockConfig, type ChartBlockConfig } from "../../../blocks/chart/chart-config";
import { ChartPreview } from "../../../blocks/chart/preview";
import { newChartConfigOf, newChartSourceIds, summarizeChartChange, withNewChartConfig, type ChartCardTable } from "./chart-style";
import { newBlockLabelKey, newBlockRefs, summarizeNewBlock } from "./new-block";
import { cleanCalcName, parseCalcRewrite, type CalcCheckSummary, type CalcWriteTo } from "./calc-proposal";
import { ownGet } from "../../../lib/own-table";
import { isTextChange } from "./review/review-model";
import { DiffText } from "./review/DiffText";

/** busy = サイドピーク・別ウィンドウの未保存の編集を書き出せず、書かなかった。もう一度押せる */
export type EditProposalStatus = "pending" | "applied" | "declined" | "stale" | "failed" | "busy";

/** 表示用: 変更に今の状態を添えたもの */
type EditProposalChange = ChatEditChange & { status: EditProposalStatus };

export type EditProposalCardProps = {
  proposal: ChatEditProposal;
  /** 変更 ID → 今の状態（無い変更は未決） */
  statuses: Readonly<Record<string, EditProposalStatus>>;
  onApply: (changeIds: string[]) => void;
  onDecline: (changeIds: string[]) => void;
  /** 反映済みの変更を元に戻す（反映した直後だけ出す） */
  onUndo?: (changeIds: string[]) => void;
  /** 対象を開く */
  onOpenTarget?: () => void;
  /** 文字の直しを、本文に重ねて見る。渡すと、文字の直しの一覧は畳んで出す */
  onReviewInBody?: () => void;
  /** 外の AI から届いた案。捨てる言葉を「見送る」にする */
  received?: boolean;
  /** 反映中（ボタンを止める） */
  busy?: boolean;
  /** チャートの案を実物の図で描くための表（対象の文書から集めたもの）。無ければ文字の要約だけ */
  chartTables?: ChartCardTable[];
  /** 利用者が選び直した after（変更 ID → after）。無い変更は案のまま */
  afterOverrides?: Readonly<Record<string, string>>;
  /** チャートの案で図の型・列を選び直したとき。渡さなければ選び直せない */
  onEditAfter?: (changeId: string, after: string) => void;
};

export function EditProposalCard({
  proposal: stored,
  statuses,
  onApply,
  onDecline,
  onUndo,
  onOpenTarget,
  received,
  onReviewInBody,
  busy,
  chartTables,
  afterOverrides,
  onEditAfter,
}: EditProposalCardProps) {
  const t = useT();
  const proposal = {
    ...stored,
    changes: stored.changes.map(
      (c): EditProposalChange => ({ ...c, after: ownGet(afterOverrides, c.id) ?? c.after, status: ownGet(statuses, c.id) ?? "pending" }),
    ),
  };
  const pendingIds = proposal.changes.filter((c) => c.status === "pending" || c.status === "busy").map((c) => c.id);
  const appliedIds = proposal.changes.filter((c) => c.status === "applied").map((c) => c.id);
  // 文字の直しは本文に重ねて見るのが主。ここでの一覧は、押したときだけ開く
  const [listOpen, setListOpen] = useState(false);
  const canReview = !!onReviewInBody && proposal.changes.some((c) => isTextChange(c) && (c.status === "pending" || c.status === "busy" || c.status === "stale"));
  const folded = canReview && !listOpen;
  const shown = folded ? proposal.changes.filter((c) => !isTextChange(c)) : proposal.changes;
  // まとめてのボタンは、ここに並んでいる案だけに効く（畳んでいる文字の直しは、本文の側のバーで扱う）
  const shownPending = shown.filter((c) => pendingIds.includes(c.id)).map((c) => c.id);
  const Icon = proposal.target.kind === "skill" ? Sparkles : FileText;

  return (
    <section
      // min-w-0: 中の長い行（計算の式など）で、カードがチャットの欄より広がらないように
      className="min-w-0 max-w-full rounded-xl border border-border bg-card text-sm shadow-sm"
      aria-label={t("editProposal.aria", { title: proposal.target.title })}
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Icon size={14} className="shrink-0 text-muted-foreground" aria-hidden />
        <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
          {t(proposal.target.kind === "skill" ? "editProposal.kindSkill" : "editProposal.kindNote")}
        </span>
        <button
          type="button"
          className="min-w-0 truncate font-medium text-foreground hover:underline disabled:no-underline"
          onClick={onOpenTarget}
          disabled={!onOpenTarget}
          title={proposal.target.title}
        >
          {proposal.target.title}
        </button>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {/* 1 件のときは単数形（英語の "1 changes" を避ける） */}
          {proposal.changes.length === 1
            ? t("editProposal.countOne")
            : t("editProposal.count", { count: String(proposal.changes.length) })}
        </span>
      </header>

      {proposal.reason && <p className="px-3 pt-2 text-xs text-muted-foreground">{proposal.reason}</p>}

      {canReview && (
        <div className="flex flex-wrap items-center gap-2 px-3 pt-2 last:pb-2">
          <button
            type="button"
            className="rounded-md bg-primary px-2.5 py-1 text-xs text-primary-foreground hover:opacity-90"
            onClick={onReviewInBody}
            data-test="edit-proposal-review"
          >
            {t("editReview.open")}
          </button>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
            onClick={() => setListOpen((v) => !v)}
            aria-expanded={listOpen}
          >
            {t(listOpen ? "editReview.hideList" : "editReview.showList")}
          </button>
        </div>
      )}

      <ol className={shown.length > 0 ? "space-y-2 px-3 py-2" : "pb-2"}>
        {shown.map((c) => (
          <li key={c.id}>
            <ChangeRow
              change={c}
              busy={busy}
              onApply={() => onApply([c.id])}
              onDecline={() => onDecline([c.id])}
              received={received}
              chartTables={chartTables}
              onEditAfter={onEditAfter ? (after) => onEditAfter(c.id, after) : undefined}
            />
          </li>
        ))}
      </ol>

      {(shownPending.length > 1 || (appliedIds.length > 0 && onUndo)) && (
        <footer className="flex items-center justify-end gap-2 border-t border-border px-3 py-2">
          {appliedIds.length > 0 && onUndo && (
            <button
              type="button"
              className="mr-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => onUndo(appliedIds)}
              disabled={busy}
            >
              <Undo2 size={12} aria-hidden />
              {t("editProposal.undo")}
            </button>
          )}
          {shownPending.length > 1 && (
            <>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
                onClick={() => onDecline(shownPending)}
                disabled={busy}
              >
                {t(received ? "chartOffer.dismissAll" : "editProposal.declineAll")}
              </button>
              <button
                type="button"
                className="rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground hover:opacity-90 disabled:opacity-50"
                onClick={() => onApply(shownPending)}
                disabled={busy}
              >
                {t("editProposal.applyAll", { count: String(shownPending.length) })}
              </button>
            </>
          )}
        </footer>
      )}
    </section>
  );
}

function ChangeRow({
  change,
  busy,
  received,
  onApply,
  onDecline,
  chartTables,
  onEditAfter,
}: {
  change: EditProposalChange;
  busy?: boolean;
  received?: boolean;
  onApply: () => void;
  onDecline: () => void;
  chartTables?: ChartCardTable[];
  onEditAfter?: (after: string) => void;
}) {
  const t = useT();
  const opLabel = t(
    change.op === "replace"
      ? "editProposal.opReplace"
      : change.op === "insert"
        ? "editProposal.opInsert"
        : change.op === "chart"
          ? "editProposal.opChart"
          : change.op === "calc"
            ? "editProposal.opCalc"
          : change.op === "block"
            ? (newBlockLabelKey(change.after) ?? "editProposal.opInsert")
            : "editProposal.opDelete",
  );
  const settled = change.status !== "pending" && change.status !== "busy";
  // チャートの案の図: 新しいチャートは after の中の設定、見た目の変更は after そのもの
  const chartRaw =
    change.op === "block" ? newChartConfigOf(change.after) : change.op === "chart" ? (change.after ?? null) : null;
  const editChart =
    onEditAfter && !settled && !busy && chartRaw !== null
      ? (next: ChartBlockConfig) => {
          const raw = serializeChartBlockConfig(next);
          onEditAfter(change.op === "block" ? withNewChartConfig(change.after ?? "", raw) : raw);
        }
      : undefined;
  // 図を出すのは、この案の系列が参照する表がすべて手元にあるときだけ（欠けたら文字の要約に戻る）
  const chartIds = chartRaw !== null ? newChartSourceIds(chartRaw) : [];
  const withPreview =
    chartIds.length > 0 && !!chartTables && chartIds.every((id) => chartTables.some((tb) => tb.id === id));

  return (
    <div className={`min-w-0 rounded-md border border-border ${settled ? "opacity-70" : ""}`}>
      <div className="flex items-center gap-2 px-2 py-1">
        <span className="text-xs font-medium text-muted-foreground">{opLabel}</span>
        <span className="ml-auto">
          <StatusOrActions status={change.status} busy={busy} received={received} onApply={onApply} onDecline={onDecline} />
        </span>
      </div>
      {change.status === "busy" && (
        <p className="px-2 pb-1 text-xs text-amber-700 dark:text-amber-400">{t("editProposal.statusBusy")}</p>
      )}
      {withPreview && <ChartCardPreview configRaw={chartRaw!} tables={chartTables!} onChange={editChart} />}
      {change.op === "chart" && <ChartChangeBody before={change.before} after={change.after ?? ""} />}
      {change.op === "calc" && <CalcChangeBody before={change.before} after={change.after} />}
      {change.op === "block" && (
        <NewBlockBody after={change.after} blockId={change.blockId} before={change.before} withPreview={withPreview} />
      )}
      {(change.op === "replace" || change.op === "delete") && change.before !== undefined && (
        <DiffText before={change.before} after={change.op === "delete" ? "" : (change.after ?? "")} />
      )}
      {change.op === "insert" && change.before !== undefined && (
        <p className="truncate px-2 pb-1 text-xs text-muted-foreground" title={change.before}>
          {t("editProposal.insertAfter", { text: oneLine(change.before) })}
        </p>
      )}
      {change.op === "insert" && change.after !== undefined && <DiffText before="" after={change.after} />}
    </div>
  );
}

/** チャートの案の実物の図。onChange があれば図の型と列を選び直せる */
function ChartCardPreview({
  configRaw,
  tables,
  onChange,
}: {
  configRaw: string;
  tables: ChartCardTable[];
  onChange?: (next: ChartBlockConfig) => void;
}) {
  const t = useT();
  const config = useMemo(() => {
    try {
      return parseChartBlockConfig(configRaw);
    } catch {
      return null;
    }
  }, [configRaw]);
  if (!config) return null;
  return (
    <div className="px-2 py-1.5">
      <ChartPreview config={config} tables={tables} onChange={onChange} />
      {onChange && <p className="pt-1 text-[11px] text-muted-foreground">{t("editProposal.chartFineTuneHint")}</p>}
    </div>
  );
}

/** 足すブロックの中身。種類ごとの要約を出す（今はチャート: 使う列と、既定から変える見た目） */
function NewBlockBody({
  after,
  blockId,
  before,
  withPreview,
}: {
  after?: string;
  blockId: string;
  before?: string;
  /** 実物の図を出しているとき。使う列は図の下の欄に出ているので、箇条は省く */
  withPreview?: boolean;
}) {
  const t = useT();
  const summary = summarizeNewBlock(after, t);
  if (!summary) return <p className="px-2 pb-1 text-xs text-muted-foreground">{t("editProposal.statusFailed")}</p>;
  if (summary.kind === "calc") {
    return (
      <NewCalcBody
        source={summary.source}
        name={summary.name}
        writeTo={summary.writeTo}
        check={summary.check}
        blockId={blockId}
        before={before}
        after={after}
      />
    );
  }
  if (summary.kind === "python") {
    return <NewPythonBody code={summary.code} tables={summary.tables} blockId={blockId} before={before} after={after} />;
  }
  const { series, settings } = summary.chart;
  // 置く場所: 使う表の直後か、本文のあるブロックの直後（反映もこの 2 つしか通さない）
  const at = series.findIndex((s) => s.sourceBlockId === blockId);
  const place = at >= 0 ? t("editProposal.newChartAfterTable", { n: String(at + 1) }) : t("editProposal.insertAfter", { text: oneLine(before ?? "") });
  // 列名などの値は翻訳の差し込みを通さず、別のテキストとして並べる
  return (
    <>
      <div className="bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/30">
        <p className="truncate pb-1 text-xs text-muted-foreground" title={place}>{place}</p>
        {!withPreview && (
          <>
            <p className="pb-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">{t("editProposal.newChartData")}</p>
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-foreground">
              {series.map((s, i) => (
                <li key={i} className="break-words">
                  {s.label}: {t("editProposal.chartColX")} {s.x} / {t("editProposal.chartColY")} {s.y}
                  {s.error !== undefined && <> / {t("chart.errorColumn")} {s.error}</>}
                  {s.group !== undefined && <> / {t("chart.boxGroup")} {s.group}</>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {settings.length > 0 && (
        <div className="px-2 py-1.5">
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-foreground">
            {settings.map((l, i) => (
              <li key={i} className="break-words">{l.kind === "change" ? <>{l.label}: {l.to}</> : <>{l.text}</>}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** 新しい計算ブロックの案: 置く場所・名前・式 */
function NewCalcBody({
  source,
  name,
  writeTo,
  check,
  blockId,
  before,
  after,
}: {
  source: string;
  name: string;
  writeTo: CalcWriteTo[];
  check: CalcCheckSummary | null;
  blockId: string;
  before?: string;
  after?: string;
}) {
  const t = useT();
  // 置く場所: 式が読む表の直後か、本文のあるブロックの直後（反映もこの 2 つしか通さない）
  const readsAnchor = newBlockRefs(after).includes(blockId);
  const place = readsAnchor ? t("editProposal.newCalcAfterTable") : t("editProposal.insertAfter", { text: oneLine(before ?? "") });
  return (
    <div className="min-w-0 bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/30">
      <p className="truncate pb-1 text-xs text-muted-foreground" title={place}>{place}</p>
      {name && <p className="break-words pb-1 text-xs font-medium text-foreground">{name}</p>}
      <CalcSource text={source} />
      {/* 表の値（Excel が保存した値など）との照合と、反映で書き戻す列 */}
      {check && (
        <p className="pt-1.5 text-xs text-foreground">
          {t("editProposal.calcCheck", { matched: String(check.matched), total: String(check.total) })}
        </p>
      )}
      {!!check?.uncomputable && (
        <p className="break-words text-xs text-amber-700 dark:text-amber-400">{t("editProposal.calcUncomputable", { n: String(check.uncomputable) })}</p>
      )}
      {check?.note && <p className="break-words text-xs text-amber-700 dark:text-amber-400">{check.note}</p>}
      {writeTo.length > 0 && (
        <>
          <p className="pt-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">{t("editProposal.calcWriteTo")}</p>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-foreground">
            {writeTo.map((w) => (
              <li key={`${w.variable}-${w.tableBlockId}-${w.column}`} className="break-words">
                {w.tableName ? `${w.tableName} / ` : ""}{cleanCalcName(w.column)} ← <code className="font-mono text-[11px]">{w.variable}</code>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** 既存の計算ブロックの式の書き直し: 前の式と後の式 */
function CalcChangeBody({ before, after }: { before: string; after?: string }) {
  const t = useT();
  const next = parseCalcRewrite(after);
  if (!next) return <p className="px-2 pb-1 text-xs text-muted-foreground">{t("editProposal.statusFailed")}</p>;
  return (
    <>
      <div className="flex gap-2 bg-red-50 px-2 py-1.5 dark:bg-red-950/30">
        <span className="w-6 shrink-0 pt-px text-[11px] text-muted-foreground">{t("editProposal.before")}</span>
        <CalcSource text={before} />
      </div>
      <div className="flex gap-2 bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/30">
        <span className="w-6 shrink-0 pt-px text-[11px] text-muted-foreground">{t("editProposal.after")}</span>
        <div className="min-w-0 flex-1">
          {next.name && <p className="break-words pb-1 text-xs font-medium text-foreground">{next.name}</p>}
          <CalcSource text={next.source} />
        </div>
      </div>
    </>
  );
}

/** 式は等幅でそのまま（値はテキストとして描く）。狭いチャットでも横に流れないよう、長い行は折り返す */
/** カードに並べる表の名前の上限（超えた分は数だけ） */
const PYTHON_CARD_MAX_TABLES = 10;

/** 新しい Python ブロックの案: 置く場所・名前で使う表・コード。足しても動かないことを添える */
function NewPythonBody({
  code,
  tables,
  blockId,
  before,
  after,
}: {
  code: string;
  tables: string[];
  blockId: string;
  before?: string;
  after?: string;
}) {
  const t = useT();
  // 置く場所: コードが指す表の直後か、本文のあるブロックの直後（反映もこの 2 つしか通さない）
  const readsAnchor = newBlockRefs(after).includes(blockId);
  const place = readsAnchor ? t("editProposal.newPythonAfterTable") : t("editProposal.insertAfter", { text: oneLine(before ?? "") });
  return (
    <div className="min-w-0 bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/30">
      <p className="truncate pb-1 text-xs text-muted-foreground" title={place}>{place}</p>
      {tables.length > 0 && (
        <div className="pb-1">
          <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">{t("editProposal.pythonTables")}</p>
          {/* 表の名前は 1 つずつ枠に入れる（名前の中の区切り記号で、1 つを複数に見せさせない）。数と長さは切る */}
          <ul className="flex flex-wrap gap-1 pt-0.5">
            {tables.slice(0, PYTHON_CARD_MAX_TABLES).map((name, i) => (
              <li key={i} className="max-w-full truncate rounded-sm border border-border bg-background/60 px-1 text-xs text-foreground" title={name}>
                {name.length > 40 ? `${name.slice(0, 40)}…` : name}
              </li>
            ))}
            {tables.length > PYTHON_CARD_MAX_TABLES && (
              <li className="text-xs text-muted-foreground">{t("editProposal.pythonTablesMore", { n: String(tables.length - PYTHON_CARD_MAX_TABLES) })}</li>
            )}
          </ul>
        </div>
      )}
      <p className="pb-0.5 text-[11px] text-muted-foreground" data-test="edit-proposal-python-lines">
        {t("editProposal.pythonLines", { n: String(code.split("\n").length) })}
      </p>
      <div className="max-h-72 overflow-auto rounded-sm bg-background/60 px-1.5 py-1">
        <CalcSource text={code} />
      </div>
      <p className="break-words pt-1.5 text-xs text-muted-foreground" data-test="edit-proposal-python-note">{t("editProposal.pythonRunNote")}</p>
    </div>
  );
}

function CalcSource({ text }: { text: string }) {
  return (
    <pre className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[11px] leading-snug text-foreground">{text}</pre>
  );
}

/** チャートの見た目の「変わる点」。設定の差から作る（列の割り当ては別枠） */
function ChartChangeBody({ before, after }: { before: string; after: string }) {
  const t = useT();
  const lines = summarizeChartChange(before, after, t);
  const settings = lines.filter((l) => !l.column);
  // 値は翻訳の差し込みを通さず、別のテキストとして並べる（{to} のような文字を含んでいても崩れない）
  const row = (l: (typeof lines)[number]) => (l.kind === "change" ? <>{l.label}: {l.from} → {l.to}</> : <>{l.text}</>);
  const columns = lines.filter((l) => l.column);
  return (
    <>
      {(settings.length > 0 || columns.length === 0) && (
        <div className="bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/30">
          {settings.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-foreground">
              {settings.map((l, i) => (
                <li key={i} className="break-words">{row(l)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{t("editProposal.chartNoDiff")}</p>
          )}
        </div>
      )}
      {columns.length > 0 && (
        <div className="bg-amber-50 px-2 py-1.5 dark:bg-amber-950/30">
          <p className="pb-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">{t("editProposal.chartColumnsTitle")}</p>
          <ul className="list-disc space-y-0.5 pl-4 text-xs font-medium text-foreground">
            {columns.map((l, i) => (
              <li key={i} className="break-words">{row(l)}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function StatusOrActions({
  status,
  busy,
  received,
  onApply,
  onDecline,
}: {
  status: EditProposalStatus;
  busy?: boolean;
  received?: boolean;
  onApply: () => void;
  onDecline: () => void;
}) {
  const t = useT();
  if (status === "pending" || status === "busy") {
    return (
      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted"
          onClick={onDecline}
          disabled={busy}
        >
          <X size={12} aria-hidden />
          {t(received ? "chartOffer.dismiss" : "editProposal.decline")}
        </button>
        <button
          type="button"
          className="inline-flex items-center gap-0.5 rounded-md bg-primary px-1.5 py-0.5 text-xs text-primary-foreground hover:opacity-90 disabled:opacity-50"
          onClick={onApply}
          disabled={busy}
        >
          <Check size={12} aria-hidden />
          {t("editProposal.apply")}
        </button>
      </span>
    );
  }
  const key =
    status === "applied"
      ? "editProposal.statusApplied"
      : status === "declined"
        ? received ? "chartOffer.dismissed" : "editProposal.statusDeclined"
        : status === "stale"
          ? "editProposal.statusStale"
          : "editProposal.statusFailed";
  const tone = status === "stale" || status === "failed" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground";
  return <span className={`text-xs ${tone}`}>{t(key)}</span>;
}

function oneLine(s: string): string {
  const line = s.replace(/\s+/g, " ").trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}
