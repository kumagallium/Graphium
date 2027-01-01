// ──────────────────────────────────────────────
// プロセス一覧
//
// 各ノートが記述している手順の流れを、ノートを跨いで並べて見る。
// 素材一覧・ラベル一覧と同じ棚に並ぶが、性質はひとつ違う:
//
//   プロセスはノート本文から導出されるもので、ここでは編集できない（P-3）。
//   素材は実体が外にあって編集できるので、並べると取り違えられやすい。
//   そのため行は「開く」導線に徹し、読み取り専用であることを明示する。
//
// 表示するデータは process-index（投影キャッシュ）から来る。ここで
// グラフを組み直さない — 組み直すと右パネルと構造が食い違う（P-1）。
//
// 右のプレビューはノート編集時の手順フローと同じ StepFlowView を使う。
// 別の描き方をすると「同じものを見ている」感覚が切れるため、コールバックを
// 渡さないことで読み取り専用にするだけに留める。
// ──────────────────────────────────────────────

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { GitBranch, GitFork, ArrowRight, CornerDownRight, ExternalLink } from "lucide-react";
import { useT } from "../../i18n";
import { areStepsConnected, type ProcessIndex, type ProcessIndexEntry } from "./process-index";
import { StepFlowView } from "./step-flow-view";
import type { GraphiumIndex } from "../navigation/index-file";
import { buildStepLineage, flattenLineage, type LineageNode } from "./step-lineage";
import { buildStepLineageFlow } from "./step-lineage-flow";
import { listSearchInputProps } from "@/hooks/use-list-search-hotkey";

export type ProcessGalleryViewProps = {
  processIndex: ProcessIndex | null;
  /** 続き・計画のつながりを読むための索引。無ければ、受け渡しだけでまとめる */
  noteIndex?: GraphiumIndex | null;
  onBack: () => void;
  onNavigateNote: (noteId: string) => void;
  onForkProcess: (noteId: string) => Promise<string | null>;
  /**
   * 戻るボタンを出さない。呼び出し側が別の切り替え導線を持つとき
   * （共有ライブラリのプロセスタブ）に使う。既定は従来どおり表示する。
   */
  hideBack?: boolean;
  /**
   * fork ボタンの文言。共有ライブラリでは「自分のノートに派生」と言い方が変わるので
   * 差し替えられるようにする。未指定なら従来どおり process.fork。
   */
  forkLabel?: string;
  /**
   * 見出しの行（戻る・題・件数）ごと出さない。ステップの画面のタブの下に置くとき、
   * 題と件数はタブが示すので、同じ名前を 2 度出さないために使う。
   */
  hideHeader?: boolean;
};

/** 一覧（最小 340px）と図を並べられる幅。これより狭いと一覧だけを出し、行を押すと図に切り替える */
export const SPLIT_MIN_WIDTH = 720;

/**
 * この画面に使える幅が、一覧と図を並べるには足りないか。
 * iPad の縦は左ナビの開閉で幅が変わるので、画面の幅ではなく置かれた場所の幅で見る
 */
function useNarrow() {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.getBoundingClientRect().width;
      // 0 は、まだ置かれていない・隠れているとき
      if (width > 0) setNarrow(width < SPLIT_MIN_WIDTH);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, narrow };
}

type SortKey = "stepCount" | "modifiedAt" | "title";

/** 行に出す工程の先頭いくつか。多いノートで行が伸びないように抑える */
const PREVIEW_STEPS = 3;

function formatDate(isoDate: string): string {
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function ProcessGalleryView({
  processIndex,
  noteIndex = null,
  onBack,
  onNavigateNote,
  onForkProcess,
  hideBack = false,
  forkLabel,
  hideHeader = false,
}: ProcessGalleryViewProps) {
  const t = useT();
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("modifiedAt");
  const [sortAsc, setSortAsc] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 狭い幅で、行を押して図を開いているか */
  const [flowOpen, setFlowOpen] = useState(false);
  const { ref: rootRef, narrow } = useNarrow();
  const [forkingNoteId, setForkingNoteId] = useState<string | null>(null);
  const [forkError, setForkError] = useState(false);
  const processes = processIndex?.processes ?? [];

  const lineage = useMemo(() => buildStepLineage(processes, noteIndex), [processes, noteIndex]);
  // 当たったノートのある流れを、流れごと出す（前後のつながりを切らない）。当たっていない行は薄くする
  const groups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // 工程名でも引けるようにする — 「焼成をやったノート」の探し方はこれが自然
    const hit = (node: LineageNode) =>
      !q ||
      node.title.toLowerCase().includes(q) ||
      !!node.process?.graph.steps.some((s) => s.name.toLowerCase().includes(q));
    return lineage
      .map((group) => ({
        ...group,
        rows: flattenLineage(group.root).map((row) => ({ ...row, hit: hit(row.node) })),
      }))
      .filter((group) => group.rows.some((row) => row.hit))
      .sort((a, b) => {
        let cmp = 0;
        if (sortKey === "stepCount") cmp = a.stepCount - b.stepCount;
        else if (sortKey === "modifiedAt")
          cmp = new Date(a.modifiedAt).getTime() - new Date(b.modifiedAt).getTime();
        else cmp = a.root.title.localeCompare(b.root.title);
        return sortAsc ? cmp : -cmp;
      });
  }, [lineage, searchQuery, sortKey, sortAsc]);
  const filtered = useMemo(
    () => groups.flatMap((g) => g.rows.flatMap((r) => (r.hit && r.node.process ? [r.node.process] : []))),
    [groups],
  );

  // 更新関数の中で別の setState を呼ばない。StrictMode（dev）は更新関数を 2 回呼ぶので、
  // 中で向きを反転すると 2 回反転して元に戻る（同じ見出しを 2 回押しても向きが変わらない）
  const handleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortAsc((asc) => !asc);
      return;
    }
    // 件数・日付は多い/新しい順、名前は五十音順が既定
    setSortKey(key);
    setSortAsc(key === "title");
  };

  const sortButton = (key: SortKey, label: string) => (
    <button
      onClick={() => handleSort(key)}
      className={`text-[11px] px-2 py-1 rounded transition-colors ${
        sortKey === key
          ? "bg-primary/10 text-primary font-semibold"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
      {sortKey === key && (sortAsc ? " ↑" : " ↓")}
    </button>
  );

  // 右が空のままだと何を見せるペインなのか伝わらないので、明示選択が無ければ先頭を見せる。
  // effect で選択 state を書き戻さない — 絞り込みのたびに選択が動いて読めなくなる。
  const rows = groups.flatMap((g) => g.rows);
  const selectedNode = (rows.find((r) => r.node.noteId === selectedId) ?? rows.find((r) => r.hit))?.node ?? null;
  /** 選んだ行のノートのステップ。計画の行では null */
  const selected = selectedNode?.process ?? null;
  // 選んだ行とその下を 1 枚で見せる（計画なら全体、途中の行ならその枝）
  const lineageGraph = useMemo(
    () => (selectedNode ? buildStepLineageFlow(selectedNode, processIndex, noteIndex) : null),
    [selectedNode, processIndex, noteIndex],
  );
  // 大きすぎて 1 枚にできないときは、選んだノートの分だけを出す
  const ownGraph = useMemo(
    () =>
      selectedNode?.process && !lineageGraph
        ? buildStepLineageFlow({ ...selectedNode, children: [] }, processIndex, noteIndex)
        : null,
    [selectedNode, lineageGraph, processIndex, noteIndex],
  );
  const shownGraph = lineageGraph ?? ownGraph;

  // 開いた行が無くなったら（ノートを消したなど）一覧に戻す
  const showFlow = !narrow || (flowOpen && !!selectedNode && selectedNode.noteId === selectedId);
  const showList = !narrow || !showFlow;
  // 狭い幅では先頭の行を選んだ扱いにしない（まだ何も開いていない）
  const markedId = narrow ? selectedId : (selectedNode?.noteId ?? null);
  const openRow = (noteId: string) => {
    setSelectedId(noteId);
    setForkError(false);
    setFlowOpen(true);
  };

  const handleFork = async () => {
    if (!selected || forkingNoteId) return;
    setForkingNoteId(selected.noteId);
    setForkError(false);
    try {
      const newNoteId = await onForkProcess(selected.noteId);
      if (!newNoteId) setForkError(true);
    } catch {
      setForkError(true);
    } finally {
      setForkingNoteId(null);
    }
  };

  return (
    <div ref={rootRef} className="flex-1 flex flex-col min-w-0 overflow-hidden bg-background">
      <div className="flex-1 flex overflow-hidden">
        {/* 左: 一覧。図を開いている間も外さない（戻ったときに、検索と読んでいた位置が残る） */}
        <div
          className={`${showList ? "flex" : "hidden"} flex-col overflow-hidden shrink-0`}
          style={narrow ? { width: "100%" } : { width: "44%", minWidth: 340 }}
        >
          {!hideHeader && (
          <div className="flex items-center gap-3 px-6 py-4 border-b border-border">
            {!hideBack && (
              <button
                onClick={onBack}
                className="gph-touch-target text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                {t("common.back")}
              </button>
            )}
            <span className="text-sm font-semibold text-foreground">{t("process.title")}</span>
            <span className="text-xs text-muted-foreground">
              {t("process.count", { n: String(filtered.length) })}
            </span>
          </div>
          )}

          <div className="px-6 py-2 border-b border-border flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              {...listSearchInputProps}
              placeholder={t("process.search")}
              className="flex-1 min-w-[9rem] max-w-xs text-xs px-3 py-1.5 rounded border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition-colors"
            />
            <div className="flex shrink-0 items-center gap-1 ml-auto whitespace-nowrap">
              {sortButton("stepCount", t("process.sortSteps"))}
              {sortButton("modifiedAt", t("asset.sortDate"))}
              {sortButton("title", t("process.sortTitle"))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {groups.length === 0 && (
              <div className="px-6 py-10 text-center text-xs text-muted-foreground">
                {processes.length === 0 ? t("process.empty") : t("process.noMatch")}
              </div>
            )}
            {groups.map((group) => (
              <div key={group.root.noteId} className="border-b border-border">
                {group.rows.map(({ node, depth, hit }) =>
                  node.process ? (
                    <ProcessRow
                      key={node.noteId}
                      process={node.process}
                      depth={depth}
                      dimmed={!hit}
                      noteCount={depth === 0 && group.noteCount > 1 ? group.noteCount : undefined}
                      selected={node.noteId === markedId}
                      onSelect={() => openRow(node.noteId)}
                    />
                  ) : (
                    <PlanRow
                      key={node.noteId}
                      title={node.title}
                      depth={depth}
                      dimmed={!hit}
                      noteCount={depth === 0 ? group.noteCount : undefined}
                      selected={node.noteId === markedId}
                      onSelect={() => openRow(node.noteId)}
                    />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 右: 手順フローのプレビュー（ノート編集時と同じ描画） */}
        {showFlow && (
        <div className={`flex-1 flex flex-col min-w-0 border-border ${narrow ? "" : "border-l"}`}>
          {selectedNode ? (
            <>
              {narrow && (
                <button
                  onClick={() => setFlowOpen(false)}
                  className="self-start px-4 pt-2.5 pb-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {t("process.backToList")}
                </button>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2.5 border-b border-border">
                <span className="max-w-full text-xs font-medium text-foreground truncate">{selectedNode.title}</span>
                <span className="text-[10px] text-text-tertiary shrink-0">
                  {t("process.previewReadOnly")}
                </span>
                <button
                  onClick={() => onNavigateNote(selectedNode.noteId)}
                  className="ml-auto shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded text-primary hover:bg-primary/10 transition-colors"
                >
                  <ExternalLink size={11} strokeWidth={2.2} />
                  {t("process.openNote")}
                </button>
                {selected && (
                  <button
                    onClick={handleFork}
                    disabled={forkingNoteId !== null}
                    className="shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-border text-foreground hover:bg-surface-hover disabled:opacity-50 disabled:cursor-wait transition-colors"
                  >
                    <GitFork size={11} strokeWidth={2.2} />
                    {forkingNoteId === selected.noteId
                      ? t("process.forking")
                      : (forkLabel ?? t("process.fork"))}
                  </button>
                )}
              </div>
              {forkError && (
                <div role="alert" className="px-4 py-1.5 border-b border-border text-[11px] text-destructive">
                  {t("process.forkFailed")}
                </div>
              )}
              {!lineageGraph && (
                <div className="px-4 py-1.5 border-b border-border text-[11px] text-muted-foreground">
                  {t(selected ? "process.flowTooLarge" : "process.planTooLarge")}
                </div>
              )}
              <div className="flex-1 min-h-0">
                {/* コールバックを渡さない = 読み取り専用（P-3）。
                    variant="preview" で属性テーブルを畳み、縮小の下限を上げる。

                    key で作り直すのは必須。StepFlowView は「全ノードが measure され
                    てから ELK を流す」作りなので、同じインスタンスに別プロセスの
                    graph を渡すと新旧のノードが混ざって数が合わず、レイアウトが
                    走らないまま全ノードが原点に重なる（実際に選択を切り替えて再現）。 */}
                {shownGraph && (
                  <StepFlowView
                    key={`${selectedNode.noteId}:${processIndex?.updatedAt ?? ""}`}
                    graph={shownGraph}
                    variant="preview"
                    onOpenExternalNote={onNavigateNote}
                    // 帯の題の横の「ノートを開く」
                    onOpenNoteRef={(ref) => ref.noteId && onNavigateNote(ref.noteId)}
                    // ノートをまたぐ図は、縮めてでも全体を収める
                    fitMinZoom={lineageGraph && selectedNode.children.length > 0 ? 0.3 : undefined}
                  />
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center px-8 text-center text-xs text-muted-foreground">
              {t("process.selectHint")}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}

/** 字下げの段。深い流れでも題が読めるように、4 段で止める */
const MAX_INDENT = 4;
const INDENT = 18;

/** 続きの行の左に引く縦線（段ごとに 1 本） */
function LineageRails({ depth }: { depth: number }) {
  return (
    <>
      {Array.from({ length: Math.min(depth, MAX_INDENT) }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className="absolute top-0 bottom-0 w-px bg-border"
          style={{ left: 24 + 5 + i * INDENT }}
        />
      ))}
    </>
  );
}

function NoteCount({ n }: { n: number }) {
  const t = useT();
  return (
    <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
      {t("process.noteCount", { n: String(n) })}
    </span>
  );
}

/** ステップを持たない計画ノートの行。押すと、計画の全体が右に出る */
function PlanRow({
  title,
  depth,
  dimmed,
  noteCount,
  selected,
  onSelect,
}: {
  title: string;
  depth: number;
  dimmed: boolean;
  noteCount?: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useT();
  return (
    <button
      onClick={onSelect}
      aria-current={selected}
      className={`relative w-full text-left py-3 pr-6 transition-colors ${
        selected ? "bg-primary/8" : "hover:bg-surface-hover"
      }`}
      style={{
        paddingLeft: 24 + Math.min(depth, MAX_INDENT) * INDENT,
        boxShadow: selected ? "inset 2px 0 0 var(--color-primary)" : undefined,
      }}
    >
      <LineageRails depth={depth} />
      <span className="flex items-center gap-2">
        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
          {t("process.plan")}
        </span>
        <span className={`truncate text-sm font-medium ${dimmed ? "text-muted-foreground" : "text-foreground"}`}>
          {title}
        </span>
        {noteCount !== undefined && <NoteCount n={noteCount} />}
      </span>
    </button>
  );
}

function ProcessRow({
  process,
  depth,
  dimmed,
  noteCount,
  selected,
  onSelect,
}: {
  process: ProcessIndexEntry;
  depth: number;
  /** 検索に当たっていないが、同じ流れなので出している行 */
  dimmed: boolean;
  /** 流れの先頭の行に出す、またがっているノートの数 */
  noteCount?: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useT();
  const { summary, graph } = process;
  const head = graph.steps.slice(0, PREVIEW_STEPS);
  const rest = graph.steps.length - head.length;

  return (
    <button
      onClick={onSelect}
      aria-current={selected}
      className={`relative w-full text-left py-3 pr-6 transition-colors ${
        selected ? "bg-primary/8" : "hover:bg-surface-hover"
      }`}
      style={{
        paddingLeft: 24 + Math.min(depth, MAX_INDENT) * INDENT,
        boxShadow: selected ? "inset 2px 0 0 var(--color-primary)" : undefined,
      }}
    >
      <LineageRails depth={depth} />
      <div className="flex items-center gap-2">
        <span className={`text-sm font-medium truncate ${dimmed ? "text-muted-foreground" : "text-foreground"}`}>
          {process.title}
        </span>
        {noteCount !== undefined && <NoteCount n={noteCount} />}
        {summary.branching && (
          <span
            className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border border-border text-muted-foreground shrink-0"
          >
            <GitBranch size={9} strokeWidth={2.2} />
            {t("process.branching")}
          </span>
        )}
        <span className="ml-auto text-[10px] text-text-tertiary shrink-0">
          {formatDate(process.sourceModifiedAt)}
        </span>
      </div>

      {/* 工程の並び。プロセスらしさは名前より流れに出る */}
      <div className="mt-1.5 flex items-center gap-1 text-[11px] text-muted-foreground min-w-0">
        {head.map((step, i) => (
          <span key={step.id} className="flex items-center gap-1 min-w-0">
            {/* 矢印は実際につながっている所だけ。つながっていない並びは「・」で区切る */}
            {i > 0 &&
              (areStepsConnected(graph, head[i - 1].id, step.id) ? (
                <ArrowRight size={10} strokeWidth={2} className="shrink-0 text-text-tertiary" />
              ) : (
                <span aria-hidden className="shrink-0 text-text-tertiary">・</span>
              ))}
            <span className="truncate">{step.name}</span>
          </span>
        ))}
        {rest > 0 && <span className="text-text-tertiary shrink-0">+{rest}</span>}
      </div>

      <div className="mt-1 flex items-center gap-3 text-[10px] text-text-tertiary">
        <span>{t("process.stepCount", { n: String(summary.stepCount) })}</span>
        {summary.materialCount > 0 && (
          <span>{t("process.materials", { n: String(summary.materialCount) })}</span>
        )}
        {summary.toolCount > 0 && (
          <span>{t("process.tools", { n: String(summary.toolCount) })}</span>
        )}
        {summary.outputCount > 0 && (
          <span>{t("process.outputs", { n: String(summary.outputCount) })}</span>
        )}
        {process.forkedFrom && (
          <span className="inline-flex items-center gap-1">
            <CornerDownRight size={9} strokeWidth={2.2} />
            {t("process.forkedFrom", { title: process.forkedFrom.title })}
          </span>
        )}
      </div>
    </button>
  );
}
