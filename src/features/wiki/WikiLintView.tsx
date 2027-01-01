// Wiki Lint 結果表示ビュー
// 整合性チェックの結果を種別・重要度別に表示する。
// PR-B6 (v1): 検出だけでなく Fix アクション（Regenerate / Archive / Open）も提供。
// AI ナレッジ層では AI が主導権を握ってよいが、実行はユーザーのボタン押下時のみ。

import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, SetStateAction } from "react";
import { useRangeSelect } from "../../hooks/use-range-select";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle,
  Copy,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Unlink,
  Lightbulb,
  Clock,
  Archive as ArchiveIcon,
  ExternalLink,
  Scissors,
  ChevronDown,
  HelpCircle,
  MessageCircle,
  GitMerge,
} from "lucide-react";
import type { LintReport, LintIssue, LintIssueType, LintSeverity, LintQuestion } from "../../server/services/wiki-linter";
import { useT } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { SourceCheckLintSection, type SourceCheckLintSectionProps } from "./SourceCheckLintSection";
import { MaintenanceRunList, type MaintenanceListBinding } from "../knowledge-maintenance/MaintenanceRunList";
import { SourceCheckReviewList, type SourceCheckReviewListProps } from "../source-check/ui/SourceCheckReviewList";
import { AutoUpkeepPanel } from "./AutoUpkeepPanel";
import type { AutoUpkeepProgress, AutoUpkeepResult } from "./auto-upkeep";
import { countLeftoverIssues } from "./auto-tidy";
import { ThingGroupsSection, type ThingGroupProgressHooks, type ThingGroupResult } from "./ThingGroupsSection";
import type { ThingGroup } from "./thing-groups";
import { UpkeepFillGapsSection, UpkeepOneByOneDivider, UpkeepRebuildSection, type UpkeepJob } from "./UpkeepJobSections";
import { BulkRegenerateBlock } from "./BulkRegenerateBlock";
import type { UpkeepJobsView } from "./use-upkeep-jobs";
import { ownGet, ownTable } from "../../lib/own-table";

type Props = {
  report: LintReport | null;
  loading: boolean;
  onRunLint: (localOnly: boolean) => void;
  onOpenWiki: (wikiId: string) => void;
  onBack: () => void;
  /** Fix アクション (PR-B6 v1): wiki を再生成する。stale な wiki の代表的な修正。 */
  onRegenerateWiki?: (wikiId: string) => Promise<void> | void;
  /** Fix アクション (PR-B6 v1): wiki をアーカイブする。orphan / 冗長 / 古いものを退避。 */
  onArchiveWiki?: (wikiId: string) => Promise<void> | void;
  /**
   * wikiId → タイトルの解決マップ (PR-B6.2)。
   * UI は UUID を見せず、人間に判断できるタイトルで表示する。
   * 解決できなければ ID 接頭辞にフォールバック。
   */
  wikiTitleById?: Map<string, string>;
  /** wikiId → kind の解決マップ。redundant の merge ワンクリック手当てを topic 同士だけに絞るために使う */
  wikiKindById?: Map<string, string>;
  /**
   * redundant の recommendedAction（type: "merge"）が topic 同士のときだけ出る
   * 「統合」ワンクリック手当て。keepId に absorbId を吸収させる（本文の統合で AI を 1 回呼ぶ。どちらかが旧形式なら資料から組み直す）。
   */
  onMergeTopics?: (keepId: string, absorbId: string) => Promise<void> | void;
  /**
   * redundant の recommendedAction（type: "merge"）が atom（洞察）同士のときだけ出る
   * 「統合」ワンクリック手当て。keepId に absorbId を吸収させる（モデルは呼ばない）。
   */
  onMergeAtoms?: (keepId: string, absorbId: string) => Promise<void> | void;
  /**
   * stale / redundant のチェックボックス一括選択からの「まとめてアーカイブ」。
   * AI の判断（古い・冗長）は自動実行しない方針なので、ここはユーザーの明示操作のみ
   * （呼び出し元でトースト + wikiLog への記録まで行う）。
   */
  onBulkArchiveWikis?: (wikiIds: string[]) => Promise<void> | void;
  /**
   * 出典照合（Source check, v1.1）の手動の流れ。おまかせがあるときは「手動で照合する」にたたみ、
   * 無ければ点検の下に置く。既存の「クイック / フル」点検とは別レーンで、自動点検にはつながない。
   */
  sourceCheckProps?: SourceCheckLintSectionProps;
  /** 開いたときに表示するタブ。未指定なら従来どおり "check"（呼び出し側で key を変えて再マウントする想定） */
  initialTab?: WikiLintTab;
  /** 開いたときに点検結果（report）を開いておく。食い違いがあれば最初の 1 件も開く（自動の点検の知らせから来たとき） */
  initialReportOpen?: boolean;
  /**
   * 「手入れの履歴」タブ（統合・再生成・アーカイブなどの取り消し一覧）。渡さなければタブ自体を出さない。
   * 一覧の読み込みは、このタブを最初に開いたときに始める。
   */
  maintenance?: MaintenanceListBinding;
  /**
   * 「資料から作り直す」（作業 C）: missing-source 点検の手当てで、そのトピック 1 件を
   * 資料から作り直す。確認ダイアログ（AI 呼び出し回数）は呼び出し元で表示してから実行する。
   */
  onRebuildTopicWiki?: (wikiId: string) => Promise<void> | void;
  /** 旧形式（topicMarkdown を持たない）のトピック一覧。1 件以上あるときだけ専用セクションを出す */
  legacyTopics?: { id: string; title: string }[];
  /**
   * legacyTopics をまとめて資料から作り直す。確認ダイアログ（AI 呼び出し回数）は
   * 呼び出し元で表示し、キャンセルされたら null を返す。
   */
  onRebuildTopicsFromSources?: (
    topicIds: string[],
  ) => Promise<{ rebuilt: number; sourcesSkipped: number; failed: number } | null>;
  /**
   * 「次に調べること」の 1 件について「チャットで聞く」を押したときの配線。
   * ノートに紐づかないチャットの新しい会話を全画面で開き、その問いを送る想定
   * （呼び出し元は question.needs を internal/external の grounding scope に対応させる）。
   * 未指定なら「次に調べること」欄自体にボタンを出さない。
   */
  onAskLintQuestion?: (question: LintQuestion) => Promise<void> | void;
  /**
   * 「もの単位にまとめる」の組（題が「X の Y」の同じ X のページ。機械的な組分けで AI は使わない）。
   * 0 件のときは節そのものを出さない。手入れの件数・未対応の項目には数えず、おまかせでも扱わない。
   */
  thingGroups?: ThingGroup[];
  /** 組をまとめる（押したときだけ。本文を機械的に連結するので AI は使わない）。無いときは節のボタンを無効にする */
  onMergeThingGroups?: (
    groups: ThingGroup[],
    hooks?: ThingGroupProgressHooks,
  ) => Promise<ThingGroupResult[]> | ThingGroupResult[];
  /**
   * おまかせで整える（AI が点検 → 手当て → 出典照合 → 手当て を通しで行う）。渡したときは手入れタブの
   * 冒頭に出し、従来の点検（一覧から人が選ぶ）は「手動で点検する」に、出典照合の流れは「手動で照合する」に
   * たたむ。旧形式トピックの欄もおまかせが作り直すので出さない。
   * reportIsLeftover: report がおまかせの残り（未対応の項目）か、手で走らせた点検か
   */
  autoTidy?: {
    progress: AutoUpkeepProgress | null;
    result: AutoUpkeepResult | null;
    reportIsLeftover: boolean;
    onRun: () => void;
    /** 出典照合の段階の中断（照合は途中で止められる。点検と手当ては止めない） */
    onCancel?: () => void;
    /** 出典照合の要確認。「未対応の項目」の中に、点検の残りと並べて出す */
    reviewList?: SourceCheckReviewListProps;
  };
  /**
   * 設定の「ナレッジ管理」から移した一括処理（2026-11-25）。「足りないところを補う」と
   * 「全体をやり直す」の節に並べる。状態と実行は呼び出し元（useUpkeepJobs）が持ち、
   * この画面を離れても止まらない
   */
  upkeepJobs?: UpkeepJobsView;
};

/** 一括アーカイブの対象になる issue type（AI 判断のみ。機械判定の orphan 空トピック等は自動アーカイブ側で処理済み） */
const BULK_ARCHIVABLE_TYPES: ReadonlySet<LintIssueType> = new Set(["stale", "redundant"]);

/**
 * 1 件の issue から、一括アーカイブで実際にアーカイブすべき wiki id を決める。
 * - redundant: affectedWikiIds は「keep を先頭、absorb を後続」に揃える規約
 *   （LLM プロンプト・detectLocalIssues の両方）なので、先頭を残して残りだけを対象にする
 * - stale: ページ自体が陳腐化の対象なので affected 全件を対象にする
 */
function bulkArchiveTargetIds(issue: LintIssue): string[] {
  if (issue.type === "redundant") {
    return issue.affectedWikiIds.slice(1);
  }
  return issue.affectedWikiIds;
}

/**
 * 推奨どおりの統合ができる issue なら、どちらの統合（topic 同士 / atom 同士）かを返す。
 * カードの「統合」ボタンと「推奨どおりまとめて統合」の両方がこの判定を使う
 * （mergeTopicsExplicit / mergeAtomsExplicit は同種ページの統合専用）。
 */
function mergeKindOf(
  issue: LintIssue,
  deps: {
    wikiKindById?: Map<string, string>;
    onMergeTopics?: unknown;
    onMergeAtoms?: unknown;
  },
): "topic" | "atom" | null {
  const rec = issue.recommendedAction;
  if (rec?.type !== "merge") return null;
  const keepKind = deps.wikiKindById?.get(rec.keepId);
  const absorbKind = deps.wikiKindById?.get(rec.absorbId);
  if (keepKind !== absorbKind) return null;
  if (keepKind === "topic" && deps.onMergeTopics) return "topic";
  if (keepKind === "atom" && deps.onMergeAtoms) return "atom";
  return null;
}

const ISSUE_ICONS: Record<LintIssueType, typeof AlertTriangle> = ownTable({
  contradiction: ShieldAlert,
  orphan: Unlink,
  gap: Lightbulb,
  stale: Clock,
  redundant: Copy,
  "missing-source": AlertTriangle,
});

const ISSUE_TYPE_I18N_KEY: Record<LintIssueType, string> = ownTable({
  contradiction: "wikiLint.type.contradiction",
  orphan: "wikiLint.type.orphan",
  gap: "wikiLint.type.gap",
  stale: "wikiLint.type.stale",
  redundant: "wikiLint.type.redundant",
  "missing-source": "wikiLint.type.missingSource",
});

// 各 issue type で適用可能な fix アクション（PR-B6 v1）
//
// - contradiction: AI が片方を勝手に書き換えると別 issue を生むため Open のみ
// - orphan: 参照されていない → Archive で隠す or Open で手動リンク追加
// - gap: AI による穴埋めは v2 以降 → Open のみ
// - stale: Regenerate（最新 source から再生成）/ Archive / Open
// - redundant: Auto-merge は v2 以降 → Archive で片側を隠す or Open で比較
const FIX_ACTIONS_BY_TYPE: Record<LintIssueType, ReadonlyArray<"open" | "regenerate" | "archive" | "rebuild">> = ownTable({
  contradiction: ["open"],
  orphan: ["open", "archive"],
  gap: ["open"],
  stale: ["open", "regenerate", "archive"],
  redundant: ["open", "archive"],
  // missing-source: 資料から作り直す（rebuildTopicFromSources、資料が読めるところまで組み直す）。
  // 確認ダイアログは呼び出し元（onRebuildTopicWiki）側で AI 呼び出し回数を見せてから出す。
  "missing-source": ["open", "rebuild"],
});

const SEVERITY_STYLES: Record<LintSeverity, string> = ownTable({
  error: "text-red-600 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/30 dark:border-red-900/40",
  warning: "text-amber-600 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/30 dark:border-amber-900/40",
  info: "text-blue-600 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-950/30 dark:border-blue-900/40",
});

export type WikiLintTab = "check" | "operations";

export function WikiLintView({
  report,
  loading,
  onRunLint,
  onOpenWiki,
  onBack,
  onRegenerateWiki,
  onArchiveWiki,
  wikiTitleById,
  wikiKindById,
  onMergeTopics,
  onMergeAtoms,
  onBulkArchiveWikis,
  sourceCheckProps,
  initialTab,
  initialReportOpen,
  maintenance,
  onRebuildTopicWiki,
  legacyTopics,
  onRebuildTopicsFromSources,
  onAskLintQuestion,
  thingGroups,
  onMergeThingGroups,
  autoTidy,
  upkeepJobs,
}: Props) {
  const t = useT();
  // おまかせがあるときの 3 つのたたみ（未対応の項目 / 手動で点検する / 手動で照合する）。おまかせが終わるたびに閉じる
  const [leftoverOpen, setLeftoverOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(Boolean(initialReportOpen));
  const [manualSourceOpen, setManualSourceOpen] = useState(false);
  const tidyFinishedAt = autoTidy?.result?.finishedAt;
  // 開いた時点で済んでいたおまかせでは閉じない（initialReportOpen で開いた結果が隠れてしまう）
  const seenTidyFinishedAt = useRef(tidyFinishedAt);
  useEffect(() => {
    if (tidyFinishedAt && tidyFinishedAt !== seenTidyFinishedAt.current) {
      seenTidyFinishedAt.current = tidyFinishedAt;
      setLeftoverOpen(false);
      setManualOpen(false);
      setManualSourceOpen(false);
    }
  }, [tidyFinishedAt]);
  // 既定は手入れタブ。
  const [activeTab, setActiveTab] = useState<WikiLintTab>(initialTab ?? "check");
  // 手入れの履歴の一覧は、このタブを最初に開いたときに読み始める（画面を開いただけでは読まない）。
  // ensureLoaded 自体が 2 回目以降は何もしないので、依存に入れて呼び直されても害はない
  const ensureMaintenanceLoaded = maintenance?.ensureLoaded;
  useEffect(() => {
    if (activeTab === "operations") ensureMaintenanceLoaded?.();
  }, [activeTab, ensureMaintenanceLoaded]);
  const [expandedId, setExpandedId] = useState<number | null>(() => {
    const idx = initialReportOpen ? (report?.issues.findIndex((i) => i.type === "contradiction") ?? -1) : -1;
    return idx >= 0 ? idx : null;
  });
  // 一括アーカイブの選択（stale/redundant のみ選択可）。issue の配列インデックスで管理する。
  const [selectedIssueIndices, setSelectedIssueIndices] = useState<Set<number>>(new Set());
  const [bulkArchiving, setBulkArchiving] = useState(false);
  // 推奨どおりまとめて統合の進み具合（実行中だけ値を持つ）
  const [bulkMerging, setBulkMerging] = useState<{ done: number; total: number } | null>(null);
  // このセッションで一括アーカイブ済みの issue（表示から外す。再度点検を走らせれば
  // 実データから自然に消える。単発アーカイブの archivedThisSession と同じ考え方）
  const [dismissedIndices, setDismissedIndices] = useState<Set<number>>(new Set());

  // 旧形式トピックの一括「資料から作り直す」（作業 C）。確認ダイアログは
  // onRebuildTopicsFromSources 側（呼び出し元）で AI 呼び出し回数を見せてから出す。
  const [legacyRebuilding, setLegacyRebuilding] = useState(false);
  const [legacyResult, setLegacyResult] = useState<{ rebuilt: number; sourcesSkipped: number; failed: number } | null>(null);
  const handleRebuildLegacyTopics = async () => {
    if (!onRebuildTopicsFromSources || legacyRebuilding || !legacyTopics || legacyTopics.length === 0) return;
    setLegacyRebuilding(true);
    try {
      const result = await onRebuildTopicsFromSources(legacyTopics.map((t) => t.id));
      if (result) setLegacyResult(result);
    } finally {
      setLegacyRebuilding(false);
    }
  };

  // ドラッグ / Shift+クリックの範囲選択（ノート一覧・ナレッジ一覧と同じ共通フック）。
  // 選べるのは一括アーカイブできる（stale/redundant）で、まだ表示に残っている issue だけ。
  // フックは文字列 ID で扱うので、issue の配列インデックスを文字列にして渡す。
  const selectableIssueIds = useMemo(
    () =>
      (report?.issues ?? [])
        .map((issue, idx) => (
          !dismissedIndices.has(idx) && Boolean(onBulkArchiveWikis) && BULK_ARCHIVABLE_TYPES.has(issue.type)
            ? String(idx)
            : null
        ))
        .filter((id): id is string => id !== null),
    [report, dismissedIndices, onBulkArchiveWikis],
  );
  const selectedIssueIdStrings = useMemo(
    () => new Set([...selectedIssueIndices].map(String)),
    [selectedIssueIndices],
  );
  const setSelectedIssueIdStrings = (v: SetStateAction<Set<string>>) => {
    setSelectedIssueIndices((prev) => {
      const prevStrings = new Set([...prev].map(String));
      const next = typeof v === "function" ? v(prevStrings) : v;
      return new Set([...next].map(Number));
    });
  };
  const issueRange = useRangeSelect(selectableIssueIds, selectedIssueIdStrings, setSelectedIssueIdStrings);

  const toggleIssueSelected = (idx: number) => {
    setSelectedIssueIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleBulkArchive = async () => {
    if (!report || !onBulkArchiveWikis || selectedIssueIndices.size === 0 || bulkArchiving || bulkMerging) return;
    if (!(await confirmAction(t("wikiLint.bulk.confirmArchive", { count: String(selectedIssueIndices.size) }), { destructive: true }))) return;
    setBulkArchiving(true);
    try {
      const targetIds = new Set<string>();
      for (const idx of selectedIssueIndices) {
        const issue = report.issues[idx];
        if (!issue) continue;
        for (const id of bulkArchiveTargetIds(issue)) targetIds.add(id);
      }
      if (targetIds.size > 0) {
        await onBulkArchiveWikis([...targetIds]);
      }
      setDismissedIndices((prev) => new Set([...prev, ...selectedIssueIndices]));
      setSelectedIssueIndices(new Set());
    } catch (err) {
      console.error("Bulk archive failed:", err);
    } finally {
      setBulkArchiving(false);
    }
  };

  // 選んだ issue のうち、推奨どおりに統合できるもの（並びは一覧の順）
  const mergeDeps = { wikiKindById, onMergeTopics, onMergeAtoms };
  const selectedMergeable = report
    ? [...selectedIssueIndices]
        .sort((a, b) => a - b)
        .filter((idx) => {
          const issue = report.issues[idx];
          return issue !== undefined && mergeKindOf(issue, mergeDeps) !== null;
        })
    : [];

  // 推奨どおりまとめて統合。カードの「統合」を 1 件ずつ順に押すのと同じ（取り消しも 1 件ずつ）。
  // 並走させない: 統合はページの保存・ゴミ箱送りを伴い、同じページを別の組が触りうるため。
  const handleBulkMerge = async () => {
    if (!report || selectedMergeable.length === 0 || bulkMerging || bulkArchiving) return;
    if (!(await confirmAction(t("wikiLint.bulk.confirmMerge", { count: String(selectedMergeable.length) }), { destructive: true }))) return;
    const total = selectedMergeable.length;
    setBulkMerging({ done: 0, total });
    // この回で吸収したページ。後続の組が残す側・吸収側にそれを含むなら飛ばす
    // （A←B のあとの B←C は、B がもう無いので推奨の前提が崩れている）
    const absorbed = new Set<string>();
    const succeeded: number[] = [];
    try {
      for (const [i, idx] of selectedMergeable.entries()) {
        const issue = report.issues[idx];
        const rec = issue?.recommendedAction;
        const kind = issue ? mergeKindOf(issue, mergeDeps) : null;
        if (rec?.type === "merge" && kind && !absorbed.has(rec.keepId) && !absorbed.has(rec.absorbId)) {
          try {
            if (kind === "topic") await onMergeTopics!(rec.keepId, rec.absorbId);
            else await onMergeAtoms!(rec.keepId, rec.absorbId);
            absorbed.add(rec.absorbId);
            succeeded.push(idx);
          } catch (err) {
            // 失敗した組は選んだまま残す（理由は統合側のトーストが出している）
            console.error("Bulk merge failed for issue:", issue.title, err);
          }
        }
        setBulkMerging({ done: i + 1, total });
      }
    } finally {
      setDismissedIndices((prev) => new Set([...prev, ...succeeded]));
      setSelectedIssueIndices((prev) => {
        const next = new Set(prev);
        for (const idx of succeeded) next.delete(idx);
        return next;
      });
      setBulkMerging(null);
    }
  };


  // 以下は手入れタブの部品。おまかせの有無で置く場所が変わるので、ここで一度だけ組む
  const leftoverMode = Boolean(autoTidy?.reportIsLeftover);
  const leftoverIssueCount = leftoverMode && report ? countLeftoverIssues(report) : 0;
  const reviewCount = autoTidy?.reviewList?.items.length ?? 0;
  const leftoverCount = leftoverIssueCount + reviewCount;
  // AI の点検が失敗したときは、件数が 0 でも注意枠を見せる
  const showLeftover = leftoverCount > 0 || (leftoverMode && Boolean(report?.lintError));
  const questions = report?.questions ?? [];
  const gaps = leftoverMode && report ? report.issues.filter((i) => i.type === "gap") : [];

  // 足りないところを補う（対象のある行だけ。空なら節ごと出ない）
  const fillGapsSection = upkeepJobs ? <UpkeepFillGapsSection jobs={upkeepJobs.fillGaps} /> : null;
  // 旧形式トピックの「資料から作り直す」（作業 C）。おまかせが無いときだけ「全体をやり直す」の行に出す
  const legacyJobs: UpkeepJob[] = legacyTopics && legacyTopics.length > 0
    ? [{
        id: "legacyTopics",
        title: t("wikiLint.legacyTopics.summary", { count: String(legacyTopics.length) }),
        status: legacyRebuilding
          ? { kind: "running", text: t("wikiLint.legacyTopics.running") }
          : legacyResult
            ? {
                kind: "result",
                tone: legacyResult.failed > 0 ? "warn" : "ok",
                text: t("wikiLint.legacyTopics.done", {
                  rebuilt: String(legacyResult.rebuilt),
                  skipped: String(legacyResult.sourcesSkipped),
                  failed: String(legacyResult.failed),
                }),
              }
            : { kind: "idle" },
        runLabel: t("wikiLint.legacyTopics.action"),
        onRun: () => void handleRebuildLegacyTopics(),
        disabled: !onRebuildTopicsFromSources,
      }]
    : [];
  // 全体をやり直す（一番下にたたんで置く。AI を多く呼ぶ）
  const renderRebuildSection = (jobs: UpkeepJob[]) => (
    <UpkeepRebuildSection jobs={jobs}>
      {upkeepJobs?.regenerate && (
        <BulkRegenerateBlock {...upkeepJobs.regenerate} />
      )}
    </UpkeepRebuildSection>
  );

  const foldHeader = (open: boolean, onToggle: () => void, label: string) => (
    <button
      onClick={onToggle}
      aria-expanded={open}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
    >
      <ChevronDown size={13} className={`transition-transform ${open ? "" : "-rotate-90"}`} />
      {label}
    </button>
  );

  const emptyStart = (
          <div className="flex flex-col items-center justify-center h-48 px-4 text-center text-xs text-muted-foreground gap-3">
            <AlertTriangle size={28} className="opacity-30" />
            <p className="text-balance">{t("wikiLint.emptyHint")}</p>
            <div className="flex gap-2">
              <button
                onClick={() => onRunLint(true)}
                data-tooltip={t("wikiLint.quickHint")}
                className="rounded px-3 py-1.5 text-xs border border-border hover:bg-muted transition-colors"
              >
                {t("wikiLint.quickButton")}
              </button>
              <button
                onClick={() => onRunLint(false)}
                data-tooltip={t("wikiLint.fullHint")}
                className="rounded px-3 py-1.5 text-xs bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                {t("wikiLint.fullButton")}
              </button>
            </div>
          </div>
  );

  const loadingBlock = (
          <div className="flex flex-col items-center justify-center h-48 text-xs text-muted-foreground gap-2">
            <Loader2 size={24} className="animate-spin text-primary" />
            <p>{t("wikiLint.analyzingLong")}</p>
          </div>
  );

  // 点検結果の本体（サマリーと問題一覧）。hideGaps のときは穴の行を出さず、件数にも数えない
  // （穴は「次に調べること」に回す）
  const renderReportBody = (hideGaps: boolean) => report && (
    <>
      {/* サマリー */}
      <div className="px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2 mb-2">
          {report.lintError ? null : report.issues.length === 0 ? (
            <>
              <CheckCircle size={14} className="text-emerald-500" />
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                {t("wikiLint.noIssues")}
              </span>
            </>
          ) : (
            <>
              <AlertTriangle size={14} className="text-amber-500" />
              <span className="text-xs font-medium text-foreground">
                {t("wikiLint.issuesFound", { count: String(hideGaps ? countLeftoverIssues(report) : report.summary.total) })}
              </span>
            </>
          )}
          <span className="text-[10px] text-muted-foreground ml-auto">
            {new Date(report.analyzedAt).toLocaleString()}
          </span>
        </div>
        {/* AI 解析（フル点検の LLM 呼び出し）が失敗したときの注意枠。
            issues/summary はクイック（機械判定）の結果のみなので、「問題は見つかりませんでした」
            と誤読されないよう、成功時のメッセージは出さずここで明示する。 */}
        {report.lintError && (
          <LintErrorNotice message={report.lintError} kind={report.lintErrorKind} parts={report.lintParts} />
        )}
        {/* 選べる行があるあいだは、未選択でも行の高さを確保して隠すだけにする。
            選んだ瞬間にこの行が現れると下の一覧がずれ、ドラッグ中のポインタが
            1 行前の行を指してしまう（範囲が 1 行遅れて付いてくる） */}
        {onBulkArchiveWikis && (selectableIssueIds.length > 0 || selectedIssueIndices.size > 0) && (
          <div
            className={`flex items-center gap-2 mt-1 ${selectedIssueIndices.size > 0 ? "" : "invisible"}`}
            aria-hidden={selectedIssueIndices.size === 0 || undefined}
          >
            <span className="text-[10px] text-muted-foreground">
              {t("wikiLint.bulk.selected", { count: String(selectedIssueIndices.size) })}
            </span>
            <button
              onClick={handleBulkArchive}
              disabled={bulkArchiving || bulkMerging !== null}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-border bg-muted text-foreground hover:bg-muted/70 transition-colors disabled:opacity-50"
            >
              {bulkArchiving ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <ArchiveIcon size={12} />
              )}
              {t("wikiLint.bulk.archiveButton", { count: String(selectedIssueIndices.size) })}
            </button>
            {/* 推奨（残す/吸収）が付いた組を選んでいるときだけ出す。件数は統合できる組だけを数える */}
            {(selectedMergeable.length > 0 || bulkMerging) && (
              <button
                onClick={handleBulkMerge}
                disabled={bulkArchiving || bulkMerging !== null}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-primary/50 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
              >
                {bulkMerging ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    {t("wikiLint.bulk.mergeProgress", { done: String(bulkMerging.done), total: String(bulkMerging.total) })}
                  </>
                ) : (
                  <>
                    <GitMerge size={12} />
                    {t("wikiLint.bulk.mergeButton", { count: String(selectedMergeable.length) })}
                  </>
                )}
              </button>
            )}
          </div>
        )}
        {report.issues.length > 0 && (
          <div className="flex gap-3 text-[10px] text-muted-foreground">
            {report.summary.contradictions > 0 && (
              <span className="flex items-center gap-1">
                <ShieldAlert size={10} className="text-red-500" />
                {report.summary.contradictions}
              </span>
            )}
            {report.summary.orphans > 0 && (
              <span className="flex items-center gap-1">
                <Unlink size={10} className="text-amber-500" />
                {report.summary.orphans}
              </span>
            )}
            {!hideGaps && report.summary.gaps > 0 && (
              <span className="flex items-center gap-1">
                <Lightbulb size={10} className="text-blue-500" />
                {report.summary.gaps}
              </span>
            )}
            {report.summary.stale > 0 && (
              <span className="flex items-center gap-1">
                <Clock size={10} className="text-amber-500" />
                {report.summary.stale}
              </span>
            )}
            {report.summary.redundant > 0 && (
              <span className="flex items-center gap-1">
                <Copy size={10} className="text-amber-500" />
                {report.summary.redundant}
              </span>
            )}
            {report.summary.missingSource > 0 && (
              <span className="flex items-center gap-1">
                <AlertTriangle size={10} className="text-amber-500" />
                {report.summary.missingSource}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Issue リスト */}
      <div className="divide-y divide-border">
        {report.issues.map((issue, idx) => {
          if (dismissedIndices.has(idx)) return null;
          if (hideGaps && issue.type === "gap") return null;
          const bulkSelectable = Boolean(onBulkArchiveWikis) && BULK_ARCHIVABLE_TYPES.has(issue.type);
          const rangeIdx = selectableIssueIds.indexOf(String(idx));
          return (
            <IssueCard
              key={idx}
              issue={issue}
              expanded={expandedId === idx}
              onToggle={() => {
                // ドラッグで範囲選択した直後の click では開閉しない
                if (issueRange.shouldSuppressClick()) return;
                setExpandedId(expandedId === idx ? null : idx);
              }}
              onOpenWiki={onOpenWiki}
              onRegenerateWiki={onRegenerateWiki}
              onArchiveWiki={onArchiveWiki}
              onRebuildTopicWiki={onRebuildTopicWiki}
              wikiTitleById={wikiTitleById}
              wikiKindById={wikiKindById}
              onMergeTopics={onMergeTopics}
              onMergeAtoms={onMergeAtoms}
              bulkSelectable={bulkSelectable}
              bulkSelected={selectedIssueIndices.has(idx)}
              onToggleBulkSelected={() => toggleIssueSelected(idx)}
              rangeHandlers={
                rangeIdx >= 0
                  ? {
                      onRowMouseDown: (e) => issueRange.onRowMouseDown(e, rangeIdx),
                      onRowMouseEnter: () => issueRange.onRowMouseEnter(rangeIdx),
                      onCheckboxMouseDown: (e) => issueRange.onCheckboxMouseDown(e, rangeIdx),
                    }
                  : undefined
              }
            />
          );
        })}
      </div>
    </>
  );

  // 次に調べること（フル点検の LLM 出力の問いと、おまかせが残した穴）。issue（直すもの）とは別の枠にして、
  // 件数・未対応・サマリーには一切数えない。0 件のときは枠ごと出さない。
  const renderQuestions = (qs: LintQuestion[], gapIssues: LintIssue[]) => (
    <NextQuestionsSection
      questions={qs}
      gaps={gapIssues}
      onOpenWiki={onOpenWiki}
      wikiTitleById={wikiTitleById}
      onAskLintQuestion={onAskLintQuestion}
    />
  );

  return (
    <div className="flex flex-col h-full">
      {/* ヘッダー */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
        <button
          onClick={onBack}
          aria-label={t("nav.back")}
          data-tooltip={t("nav.back")}
          className="gph-touch-target text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft size={16} />
        </button>
        <div className="flex items-center gap-2">
          <Scissors size={16} className="text-primary" />
          <h2 className="text-sm font-semibold text-foreground">{t("wikiLint.header")}</h2>
        </div>
        <div className="flex-1" />
        {/* おまかせがあるときは、点検タブ冒頭の欄が押す場所（ここに同じボタンを並べない） */}
        {activeTab === "check" && !autoTidy && (
          <button
            onClick={() => onRunLint(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            {loading ? t("wikiLint.analyzingShort") : t("wikiLint.runButton")}
          </button>
        )}
      </div>

      {/* タブ — 手入れ（おまかせ・未対応・手動）と手入れの履歴（取り消しの一覧）。
          履歴が無ければタブ自体を出さない。 */}
      {maintenance && (
        <div className="px-4 pt-3 flex gap-1 border-b border-border">
          <button
            onClick={() => setActiveTab("check")}
            className={`px-3 py-1.5 text-xs rounded-t-md transition-colors ${
              activeTab === "check"
                ? "bg-primary/10 text-primary font-semibold"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {t("wikiLint.tabs.check")}
          </button>
          <button
            onClick={() => setActiveTab("operations")}
            className={`px-3 py-1.5 text-xs rounded-t-md transition-colors ${
              activeTab === "operations"
                ? "bg-primary/10 text-primary font-semibold"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {t("wikiLint.tabs.operations")}
          </button>
        </div>
      )}

      {/* 手入れの履歴タブ — 統合・再生成・アーカイブなどの取り消し一覧（直して、結果を見て、取り消す） */}
      {maintenance && activeTab === "operations" && (
        <div className="flex-1 overflow-y-auto">
          <p className="px-4 pt-3 text-xs text-muted-foreground leading-relaxed">
            {t("maintenance.section.hint")}
          </p>
          <div className="px-4 py-2">
            <MaintenanceRunList
              runs={maintenance.runs}
              states={maintenance.states}
              blockersOf={maintenance.blockersOf}
              onUndo={maintenance.onUndo}
              undoingKey={maintenance.undoingKey}
              loading={maintenance.loading}
              hasMore={maintenance.hasMore}
              onLoadMore={maintenance.onLoadMore}
              unreadableCount={maintenance.unreadableCount}
              onOpenPage={onOpenWiki}
            />
          </div>
        </div>
      )}


      {/* 手入れタブ */}
      {activeTab === "check" && (
      <div className="flex-1 overflow-y-auto">
        {autoTidy ? (
          <>
            <AutoUpkeepPanel
              progress={autoTidy.progress}
              result={autoTidy.result}
              onRun={autoTidy.onRun}
              disabled={sourceCheckProps?.running}
              onCancel={autoTidy.onCancel}
              onShowOperations={maintenance ? () => setActiveTab("operations") : undefined}
              onOpenWiki={onOpenWiki}
            />
            {/* おまかせの最中は、たたみを出さない（手当ての途中の状態を見せない） */}
            {!autoTidy.progress && (
              <>
                {/* 未対応の項目: おまかせが残した点検の問題（穴は除く）と、出典照合の要確認 */}
                {showLeftover && (
                  <div className="px-4 pt-3 pb-1">
                    {foldHeader(leftoverOpen, () => setLeftoverOpen((v) => !v), t("autoTidy.leftover.header", { count: String(leftoverCount) }))}
                    {leftoverOpen && (
                      <p className="text-[11px] text-muted-foreground mt-1 ml-4 leading-relaxed">{t("autoTidy.leftover.hint")}</p>
                    )}
                  </div>
                )}
                {showLeftover && leftoverOpen && leftoverMode && renderReportBody(true)}
                {showLeftover && leftoverOpen && autoTidy.reviewList && <SourceCheckReviewList {...autoTidy.reviewList} />}
                {/* 次に調べること: 問いと穴（直すものではないので、未対応には数えない） */}
                {leftoverMode && report && (questions.length > 0 || gaps.length > 0) && renderQuestions(questions, gaps)}
                {/* ここから下は、おまかせが実行しない 1 つずつの手入れ（おまかせの範囲と読み違えないよう小見出しで分ける） */}
                <UpkeepOneByOneDivider />
                {fillGapsSection}
                {/* 手動で点検する */}
                <div className="px-4 pt-3 pb-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {foldHeader(manualOpen, () => setManualOpen((v) => !v), t("autoTidy.manual.header"))}
                    {/* 結果があるあいだは下の開始画面が出ないので、点検のやり直しはここから */}
                    {manualOpen && report && !leftoverMode && (
                      <span className="ml-auto flex gap-1.5">
                        <button
                          onClick={() => onRunLint(true)}
                          disabled={loading}
                          data-tooltip={t("wikiLint.quickHint")}
                          className="rounded px-2 py-1 text-[11px] border border-border hover:bg-muted transition-colors disabled:opacity-50"
                        >
                          {t("wikiLint.quickButton")}
                        </button>
                        <button
                          onClick={() => onRunLint(false)}
                          disabled={loading}
                          data-tooltip={t("wikiLint.fullHint")}
                          className="rounded px-2 py-1 text-[11px] border border-border hover:bg-muted transition-colors disabled:opacity-50"
                        >
                          {loading ? t("wikiLint.analyzingShort") : t("wikiLint.fullButton")}
                        </button>
                      </span>
                    )}
                  </div>
                </div>
                {manualOpen && (
                  !report || leftoverMode
                    ? (loading ? loadingBlock : emptyStart)
                    : <>{renderReportBody(false)}{questions.length > 0 && renderQuestions(questions, [])}</>
                )}
                {/* 手動で照合する（対象・範囲を選ぶ従来の流れ） */}
                {sourceCheckProps && (
                  <>
                    <div className="px-4 pt-3 pb-1">
                      {foldHeader(manualSourceOpen, () => setManualSourceOpen((v) => !v), t("autoSourceCheck.manual.header"))}
                    </div>
                    {manualSourceOpen && <SourceCheckLintSection {...sourceCheckProps} reviewList={undefined} />}
                  </>
                )}
                {/* もの単位にまとめる（組が 0 件のときは節ごと出さない） */}
                {thingGroups && thingGroups.length > 0 && (
                  <ThingGroupsSection groups={thingGroups} onMerge={onMergeThingGroups} />
                )}
                {/* 旧形式トピックはおまかせが作り直すので、ここでは一括再生成だけ */}
                {renderRebuildSection([])}
              </>
            )}
          </>
        ) : (
          <>
            {!report && !loading && emptyStart}
            {loading && !report && loadingBlock}
            {report && (
              <>
                {renderReportBody(false)}
                {questions.length > 0 && renderQuestions(questions, [])}
              </>
            )}
            {sourceCheckProps && <SourceCheckLintSection {...sourceCheckProps} />}
            {fillGapsSection}
            {thingGroups && thingGroups.length > 0 && (
              <ThingGroupsSection groups={thingGroups} onMerge={onMergeThingGroups} />
            )}
            {renderRebuildSection(legacyJobs)}
          </>
        )}
      </div>
      )}
    </div>
  );
}

/**
 * AI 解析（フル点検の LLM 呼び出し）失敗の注意枠。
 * 見出しは短い日本語/英語の定型文、生のエラー文（英語のまま）は折りたたみの中に出す
 * （デバッグ用の詳細なので、常時は見出しだけで十分）。
 * 窓に分けた点検の一部だけが失敗したときは、できた分の結果が出ていることを伝える。
 * モデルが一度に扱える量を超えたときは、理由と対処（大きいモデルを割り当てる）を出す。
 */
function LintErrorNotice({
  message,
  kind,
  parts,
}: {
  message: string;
  kind?: LintReport["lintErrorKind"];
  parts?: LintReport["lintParts"];
}) {
  const t = useT();
  const partial = parts && parts.failed < parts.total;
  const notice = partial
    ? t("wikiLint.lintError.partial", { total: String(parts.total), failed: String(parts.failed) })
    : kind === "context"
      ? t("wikiLint.lintError.contextTooLarge")
      : t("wikiLint.lintError.notice");
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-2 mb-2">
      <div className="flex items-start gap-1.5 text-xs text-destructive">
        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1">{notice}</span>
        <button
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="ml-auto inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[10px] text-destructive/80 hover:text-destructive transition-colors"
        >
          {t("wikiLint.lintError.details")}
          <ChevronDown size={10} className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
        </button>
      </div>
      {expanded && (
        <p className="mt-1.5 text-[10px] text-destructive/80 font-mono break-words">{message}</p>
      )}
    </div>
  );
}

/**
 * 「次に調べること」欄。既定で畳んでおき、見出しに件数だけ出す。
 * 問題一覧とは別の枠（bg-muted/20 の帯）にして、直すもの（issue）と調べるものを混ぜない。
 */
function NextQuestionsSection({
  questions,
  gaps = [],
  onOpenWiki,
  wikiTitleById,
  onAskLintQuestion,
}: {
  questions: LintQuestion[];
  /** おまかせが残した穴（書かれていないこと）。直すものではなく、次に読むものとして問いと並べる */
  gaps?: LintIssue[];
  onOpenWiki: (wikiId: string) => void;
  wikiTitleById?: Map<string, string>;
  onAskLintQuestion?: (question: LintQuestion) => Promise<void> | void;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  // 同時に 1 件だけ「聞く」を実行中にする（複数会話を同時に開始させない）
  const [askingIndex, setAskingIndex] = useState<number | null>(null);

  const resolveTitle = (id: string): string => {
    const title = wikiTitleById?.get(id);
    if (title && title.trim()) return title;
    return `${id.slice(0, 8)}…`;
  };

  const handleAsk = async (idx: number, question: LintQuestion) => {
    if (!onAskLintQuestion || askingIndex !== null) return;
    setAskingIndex(idx);
    try {
      await onAskLintQuestion(question);
    } catch (err) {
      console.error("Ask lint question failed:", err);
    } finally {
      setAskingIndex(null);
    }
  };

  return (
    <div className="border-t border-border bg-muted/20">
      <button
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-muted/40 transition-colors"
      >
        <HelpCircle size={14} className="text-blue-500 shrink-0" />
        <span className="text-xs font-medium text-foreground">
          {t("wikiLint.questions.header", { count: String(questions.length + gaps.length) })}
        </span>
        <span className="flex-1" />
        <ChevronDown
          size={14}
          className={`text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div className="divide-y divide-border border-t border-border">
          {gaps.map((g, idx) => (
            <div key={`gap-${idx}`} className="px-4 py-3">
              <p className="text-sm text-foreground">{g.title}</p>
              <p className="text-xs text-muted-foreground mt-1">{g.description}</p>
              <div className="flex items-center gap-1.5 flex-wrap mt-2">
                {g.affectedWikiIds.map((id) => (
                  <button
                    key={id}
                    onClick={() => onOpenWiki(id)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-border bg-background text-foreground hover:bg-muted transition-colors"
                  >
                    <ExternalLink size={12} />
                    {resolveTitle(id)}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {questions.map((q, idx) => (
            <div key={idx} className="px-4 py-3">
              <p className="text-sm text-foreground">{q.question}</p>
              <p className="text-xs text-muted-foreground mt-1">{q.why}</p>
              {q.needs === "external" && q.lookFor && (
                <p className="text-xs text-text-tertiary mt-0.5">
                  {t("wikiLint.questions.lookFor")}: {q.lookFor}
                </p>
              )}
              <div className="flex items-center gap-1.5 flex-wrap mt-2">
                {q.affectedWikiIds.map((id) => (
                  <button
                    key={id}
                    onClick={() => onOpenWiki(id)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-border bg-background text-foreground hover:bg-muted transition-colors"
                  >
                    <ExternalLink size={12} />
                    {resolveTitle(id)}
                  </button>
                ))}
                {onAskLintQuestion && (
                  <button
                    onClick={() => handleAsk(idx, q)}
                    disabled={askingIndex !== null}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-primary/50 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                  >
                    {askingIndex === idx ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <MessageCircle size={12} />
                    )}
                    {t("wikiLint.questions.askInChat")}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function IssueCard({
  issue,
  expanded,
  onToggle,
  onOpenWiki,
  onRegenerateWiki,
  onArchiveWiki,
  onRebuildTopicWiki,
  wikiTitleById,
  wikiKindById,
  onMergeTopics,
  onMergeAtoms,
  bulkSelectable,
  bulkSelected,
  onToggleBulkSelected,
  rangeHandlers,
}: {
  issue: LintIssue;
  expanded: boolean;
  onToggle: () => void;
  onOpenWiki: (wikiId: string) => void;
  onRegenerateWiki?: (wikiId: string) => Promise<void> | void;
  onArchiveWiki?: (wikiId: string) => Promise<void> | void;
  /** missing-source の「資料から作り直す」。確認ダイアログは呼び出し元で表示済みのものを実行するだけ */
  onRebuildTopicWiki?: (wikiId: string) => Promise<void> | void;
  wikiTitleById?: Map<string, string>;
  wikiKindById?: Map<string, string>;
  onMergeTopics?: (keepId: string, absorbId: string) => Promise<void> | void;
  onMergeAtoms?: (keepId: string, absorbId: string) => Promise<void> | void;
  /** stale/redundant のみ true。一括アーカイブのチェックボックスを出すかどうか */
  bulkSelectable?: boolean;
  bulkSelected?: boolean;
  onToggleBulkSelected?: () => void;
  /** 範囲選択（ドラッグ / Shift+クリック）のハンドラ。一括アーカイブできる行だけ渡される */
  rangeHandlers?: {
    onRowMouseDown: (e: ReactMouseEvent) => void;
    onRowMouseEnter: () => void;
    onCheckboxMouseDown: (e: ReactMouseEvent) => void;
  };
}) {
  const t = useT();
  // 応答の種類・重さは別の版のサーバーが知らない値を返しうるので、サーバー側の既定（gap・info）で受ける
  const Icon = ISSUE_ICONS[issue.type] ?? ISSUE_ICONS.gap;
  const label = t(ISSUE_TYPE_I18N_KEY[issue.type] ?? ISSUE_TYPE_I18N_KEY.gap);
  const style = SEVERITY_STYLES[issue.severity] ?? SEVERITY_STYLES.info;
  // 各 wiki ごとに「実行中アクション」を持つ（同時並行で同じ wiki に別アクションが走らないように）
  const [pendingByWiki, setPendingByWiki] = useState<Record<string, "regenerate" | "archive" | "rebuild" | null>>({});
  const [merging, setMerging] = useState(false);
  const [merged, setMerged] = useState(false);
  // 本セッションで archive 済みの wiki を覚えておく。redundant では「全部消す」のを防ぐためのガード。
  const [archivedThisSession, setArchivedThisSession] = useState<Set<string>>(new Set());

  const availableActions = FIX_ACTIONS_BY_TYPE[issue.type] ?? ["open"];
  const hasRegenerate = availableActions.includes("regenerate") && Boolean(onRegenerateWiki);
  const hasArchive = availableActions.includes("archive") && Boolean(onArchiveWiki);
  const hasRebuild = availableActions.includes("rebuild") && Boolean(onRebuildTopicWiki);

  // Redundant ガード: 統合候補をすべてアーカイブできてしまうと知識が消失するため、
  // 「残り 1 件以下」になる手前で Archive を無効化する。
  const isRedundant = issue.type === "redundant";
  const remainingCount = issue.affectedWikiIds.filter((id) => !archivedThisSession.has(id)).length;
  const redundantGuardActive = isRedundant && remainingCount <= 1;

  const runAction = async (
    wikiId: string,
    action: "regenerate" | "archive" | "rebuild",
  ) => {
    if (ownGet(pendingByWiki, wikiId)) return;
    // 確認ダイアログ。i18n 文の {title} 補間用のヒントは issue.title or wikiId 接頭辞。
    // rebuild（資料から作り直す）は AI 呼び出し回数の計算が必要なため、確認ダイアログは
    // 呼び出し元（onRebuildTopicWiki）側で表示する — ここでは実行するだけ。
    if (action !== "rebuild") {
      const titleHint = issue.title || wikiId.slice(0, 12);
      const message =
        action === "archive"
          ? t("wikiLint.action.confirmArchive", { title: titleHint })
          : t("wikiLint.action.confirmRegenerate", { title: titleHint });
      if (!(await confirmAction(message, { destructive: action === "archive" }))) return;
    }
    setPendingByWiki((p) => ({ ...p, [wikiId]: action }));
    try {
      if (action === "regenerate") await onRegenerateWiki?.(wikiId);
      else if (action === "rebuild") await onRebuildTopicWiki?.(wikiId);
      else {
        await onArchiveWiki?.(wikiId);
        setArchivedThisSession((prev) => {
          const next = new Set(prev);
          next.add(wikiId);
          return next;
        });
      }
    } catch (err) {
      console.error("Lint fix action failed:", err);
    } finally {
      setPendingByWiki((p) => ({ ...p, [wikiId]: null }));
    }
  };

  const recommended = issue.recommendedAction;

  // wikiId からタイトルを解決。無ければ ID 接頭辞で fallback。
  const resolveTitle = (id: string): string => {
    const t = wikiTitleById?.get(id);
    if (t && t.trim()) return t;
    return `${id.slice(0, 8)}…`;
  };

  // 統合のワンクリック手当ては、推奨の keep/absorb が両方 topic、または両方 atom の
  // ときだけ出す（mergeTopicsExplicit / mergeAtomsExplicit は同種ページの統合専用）。
  // 統合の要否は AI に再判定させない — 押した人の判断で統合する。
  const mergeKind = mergeKindOf(issue, { wikiKindById, onMergeTopics, onMergeAtoms });
  const canMergeTopics = mergeKind === "topic";
  const canMerge = mergeKind !== null;

  const runMerge = async () => {
    if (!canMerge || !recommended || merging || merged) return;
    setMerging(true);
    try {
      if (canMergeTopics) {
        await onMergeTopics!(recommended.keepId, recommended.absorbId);
      } else {
        await onMergeAtoms!(recommended.keepId, recommended.absorbId);
      }
      setMerged(true);
      setArchivedThisSession((prev) => new Set(prev).add(recommended.absorbId));
    } catch (err) {
      console.error("Lint merge action failed:", err);
    } finally {
      setMerging(false);
    }
  };

  return (
    <div
      className={`px-4 py-3 ${bulkSelected ? "bg-primary/5" : ""}`}
      onMouseDown={rangeHandlers?.onRowMouseDown}
      onMouseEnter={rangeHandlers?.onRowMouseEnter}
    >
      <div className="flex items-start gap-2">
        {bulkSelectable && (
          <span
            className="mt-1 shrink-0 cursor-pointer"
            data-tooltip={t("wikiList.dragToRangeSelect")}
            onMouseDown={rangeHandlers?.onCheckboxMouseDown}
          >
            <input
              type="checkbox"
              checked={Boolean(bulkSelected)}
              onChange={onToggleBulkSelected}
              onClick={(e) => e.stopPropagation()}
              aria-label={t("wikiLint.bulk.select")}
              className={rangeHandlers ? "pointer-events-none" : undefined}
            />
          </span>
        )}
        {/* 開閉は div role=button にする（button の上では範囲選択のドラッグを始められないため） */}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={onToggle}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onToggle();
            }
          }}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="flex items-start gap-2">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${style}`}>
              <Icon size={12} />
              {label}
            </span>
            <span className="text-sm font-medium text-foreground flex-1">{issue.title}</span>
            <Info size={14} className="text-muted-foreground mt-0.5 shrink-0" />
          </div>
        </div>
      </div>

      {expanded && (
        <div className="mt-2 ml-1 pl-3 border-l-2 border-border space-y-2">
          <p className="text-sm text-muted-foreground">{issue.description}</p>
          {issue.suggestion && (
            <div className="text-sm text-foreground/80 bg-muted/50 rounded px-2 py-1.5">
              <span className="font-medium">{t("wikiLint.suggestionPrefix")}</span>
              {issue.suggestion}
            </div>
          )}
          {recommended?.type === "merge" && recommended.reason && (
            <div className="text-xs text-primary/90 bg-primary/5 rounded px-2 py-1.5 border border-primary/20">
              <span className="font-medium">{t("wikiLint.action.recommendedPrefix")}</span>
              {recommended.reason}
            </div>
          )}
          {canMerge && (
            <div>
              <button
                onClick={runMerge}
                disabled={merging || merged}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-primary/50 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
              >
                {merging ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    {t("wikiLint.action.running")}
                  </>
                ) : merged ? (
                  t("wikiLint.action.mergeDone")
                ) : canMergeTopics ? (
                  t("wikiLint.action.mergeTopics")
                ) : (
                  t("wikiLint.action.mergeAtoms")
                )}
              </button>
            </div>
          )}
          {issue.affectedWikiIds.length > 0 && (
            <div className="space-y-1.5">
              {issue.affectedWikiIds.map((id) => {
                const pending = ownGet(pendingByWiki, id)!;
                const alreadyArchived = archivedThisSession.has(id);
                // 「冗長」の場合: 残り 1 件以下では Archive ボタンを無効化（知識消失防止）
                const archiveDisabledByGuard = hasArchive && redundantGuardActive && !alreadyArchived;
                const isRecommendedKeep = recommended?.type === "merge" && recommended.keepId === id;
                const isRecommendedAbsorb = recommended?.type === "merge" && recommended.absorbId === id;
                return (
                  <div key={id} className="flex items-center gap-2 flex-wrap text-xs">
                    {isRecommendedKeep && (
                      <span
                        data-tooltip={t("wikiLint.action.keeperHint")}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-success-bg text-success border border-success-border font-medium"
                      >
                        ✓ {t("wikiLint.action.keeperBadge")}
                      </span>
                    )}
                    <span
                      title={id}
                      className={`flex-1 min-w-0 truncate ${alreadyArchived ? "text-text-tertiary line-through" : "text-foreground"}`}
                    >
                      {resolveTitle(id)}
                    </span>
                    <div className="flex gap-1 shrink-0">
                      <button
                        onClick={() => onOpenWiki(id)}
                        disabled={Boolean(pending)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-border bg-background text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                      >
                        <ExternalLink size={12} />
                        {t("wikiLint.action.open")}
                      </button>
                      {hasRegenerate && !alreadyArchived && !isRecommendedAbsorb && (
                        <button
                          onClick={() => runAction(id, "regenerate")}
                          disabled={Boolean(pending)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-primary/50 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                        >
                          {pending === "regenerate" ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              {t("wikiLint.action.running")}
                            </>
                          ) : (
                            <>
                              <RefreshCw size={12} />
                              {t("wikiLint.action.regenerate")}
                            </>
                          )}
                        </button>
                      )}
                      {hasArchive && !alreadyArchived && !isRecommendedKeep && (
                        <button
                          onClick={() => runAction(id, "archive")}
                          disabled={Boolean(pending) || archiveDisabledByGuard}
                          data-tooltip={archiveDisabledByGuard ? t("wikiLint.action.redundantGuardHint") : undefined}
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                            isRecommendedAbsorb
                              ? "border border-warning-border text-warning bg-warning-bg hover:bg-warning-bg/70 font-medium"
                              : "border border-border text-muted-foreground hover:bg-muted"
                          }`}
                        >
                          {pending === "archive" ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              {t("wikiLint.action.running")}
                            </>
                          ) : (
                            <>
                              <ArchiveIcon size={12} />
                              {isRecommendedAbsorb ? t("wikiLint.action.archiveRecommended") : t("wikiLint.action.archive")}
                            </>
                          )}
                        </button>
                      )}
                      {hasRebuild && !alreadyArchived && (
                        <button
                          onClick={() => runAction(id, "rebuild")}
                          disabled={Boolean(pending)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs border border-primary/50 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                        >
                          {pending === "rebuild" ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              {t("wikiLint.action.running")}
                            </>
                          ) : (
                            <>
                              <RefreshCw size={12} />
                              {t("wikiLint.action.rebuildFromSources")}
                            </>
                          )}
                        </button>
                      )}
                      {alreadyArchived && (
                        <span className="text-xs text-text-tertiary italic">
                          {t("wikiLint.action.archivedBadge")}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
