// PC 向けメモギャラリービュー
// サイドバーの「メモ」クリックで表示。カード一覧 + メモ単体の詳細モーダル（ネットワーク図付き）

import { DIALOG_LAYER } from "@/ui/z-layers";
import type { DropdownPosition } from "@/ui/dropdown";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { StickyNote, Trash2, Archive, BookOpen, ClipboardCopy, Network, History, Plus, LayoutGrid, List as ListIcon , Folder, Bot, SmilePlus, Spline, Link2 } from "lucide-react";
import { BulkActionBar, type BulkAction } from "@/ui/bulk-action-bar";
import { CaptureDialog } from "./CaptureDialog";
import { ExpandableMemoText } from "./ExpandableMemoText";
import { MemoSourceLine } from "./MemoSourceLine";
import { memoSources, type MemoSourceLookup, type MemoSourceView } from "./memo-source";
import cytoscape from "cytoscape";
import { ensureCytoscapePlugins } from "../../lib/cytoscape-setup";
import {
  GRAPH_BG_COLOR,
  GRAPH_INIT_OPTIONS,
  baseEdgeStyle,
  baseNodeStyle,
  interactionStyles,
} from "../network-graph/graph-theme";
import { getActiveCaptures, type CaptureIndex, type CaptureEntry, type CaptureContextsEdit } from "./capture-store";
import { UNFILED_PATH } from "../note-context/folder-tree-model";
import {
  aggregateNoteContexts,
  noteContextHue,
  addNoteContext,
  removeNoteContext,
  replaceNoteContext,
} from "../note-context/context-tags";
import { ContextTagPicker } from "../note-context/ContextTagPicker";
import { ContextBadge } from "../note-context/ContextBadge";
import { FilterPopup, type FilterOption } from "@/ui/filter-popup";
import { MEMO_ORIGINS, countMemoOrigins, filterByMemoOrigin } from "./memo-origin";
import { LinkCountBadge } from "../navigation/LinkCountBadge";
import { formatDate, formatDateTime } from "../../lib/format-datetime";
import { useT } from "../../i18n";
import { useRangeSelect } from "../../hooks/use-range-select";
import { ReactionButtons } from "../reactions/ReactionButtons";
import { MemoConnectionList, type MemoConnectionListItem } from "../memo-connections/MemoConnectionList";
import { useMemoConnectSources } from "../memo-connections/connect-sources";
import { findConnectedNote } from "../memo-connections/connect-targets";
import { connectedNoteId, setMemoConnectionKept, setMemoConnectionNote, useMemoConnections } from "../memo-connections/memo-connection-store";
import { NO_REACTIONS, filterByReactions, reactionsAvailable, reactionTargetForMemo, useReaction, useReactions } from "../reactions/reaction-store";

// ── 一括削除確認ダイアログ（メモ用、AssetGalleryView と同パターン） ──

function BulkDeleteConfirmDialog({
  count,
  refNoteCount,
  onConfirm,
  onCancel,
  deleting,
}: {
  count: number;
  refNoteCount: number;
  onConfirm: () => void;
  onCancel: () => void;
  deleting: boolean;
}) {
  const t = useT();
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-sm w-full mx-4">
        <h3 className="text-sm font-semibold text-foreground mb-2">
          {t("memo.bulkDeleteConfirmTitle")}
        </h3>
        <p className="text-xs text-muted-foreground mb-4">
          {refNoteCount > 0
            ? t("memo.bulkDeleteConfirmMessage", {
                count: String(count),
                refCount: String(refNoteCount),
              })
            : t("memo.bulkDeleteConfirmMessageNoRef", { count: String(count) })}
        </p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={deleting}
            className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            disabled={deleting}
            className="px-3 py-1.5 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-50"
          >
            {deleting ? t("asset.deleting") : t("common.delete")}
          </button>
        </div>
      </div>
    </div>
  );
}

// fcose レイアウト登録
ensureCytoscapePlugins();

// ── メモ詳細モーダル（MediaDetailModal と同じパターン） ──

const MEMO_NODE_COLOR = "#c08b3e";
const MEMO_BORDER = "#a67832";
const NOTE_NODE_COLOR = "#5b8fb9";
const NOTE_BORDER = "#4a7da6";
const EDGE_COLOR = "#b8d4bb";

const graphStyle: cytoscape.StylesheetStyle[] = [
  {
    selector: "node",
    style: {
      ...baseNodeStyle,
      "background-color": "data(color)",
      width: "data(size)",
      height: "data(size)",
      "border-color": "data(borderColor)",
    },
  },
  ...interactionStyles,
  {
    // 中心のメモ。大きさは変えずウェイトと形で示す
    selector: "node.memo-node",
    style: {
      shape: "diamond",
      "font-weight": "bold" as any,
    },
  },
  {
    selector: "edge",
    style: {
      ...baseEdgeStyle,
      "line-color": EDGE_COLOR,
      "target-arrow-color": EDGE_COLOR,
      opacity: 0.7,
    },
  },
];

/** 索引を渡されないとき（Storybook など）。名前はメモに残っている写しで出す */
const NO_SOURCE_LOOKUP: MemoSourceLookup = { noteTitle: () => undefined, asset: () => undefined };

function MemoDetailModal({
  entry,
  onClose,
  onDelete,
  onArchive,
  onNavigateNote,
  onEdit,
  sources,
  onOpenSource,
}: {
  entry: CaptureEntry;
  /** 付け先（具体的なものから順）。全部を並べる */
  sources: MemoSourceView[];
  onOpenSource?: (source: MemoSourceView) => void;
  onClose: () => void;
  onDelete?: () => void;
  onArchive?: () => void;
  onNavigateNote?: (noteId: string) => void;
  onEdit?: (captureId: string, newText: string) => void;
}) {
  const t = useT();
  const graphRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const hasUsages = (entry.usedIn?.length ?? 0) > 0;
  const hasHistory = (entry.editHistory?.length ?? 0) > 0;
  const hasRightPanel = hasUsages || hasHistory;
  const [rightTab, setRightTab] = useState<"network" | "history">(hasUsages ? "network" : "history");
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(entry.text);

  const handleNavigate = useCallback(
    (noteId: string) => {
      onClose();
      onNavigateNote?.(noteId);
    },
    [onClose, onNavigateNote],
  );

  const handleSaveEdit = useCallback(() => {
    const trimmed = editText.trim();
    if (!trimmed || trimmed === entry.text || !onEdit) {
      setEditing(false);
      setEditText(entry.text);
      return;
    }
    onEdit(entry.id, trimmed);
    setEditing(false);
  }, [editText, entry, onEdit]);

  useEffect(() => {
    if (!graphRef.current || !hasUsages) return;

    const elements: cytoscape.ElementDefinition[] = [];
    const memoLabel = entry.text.length > 20 ? entry.text.slice(0, 18) + "…" : entry.text;

    // 中心: メモノード
    elements.push({
      data: {
        id: entry.id,
        label: memoLabel,
        color: MEMO_NODE_COLOR,
        borderColor: MEMO_BORDER,
        size: 44,
      },
      classes: "memo-node",
    });

    // ノートノード
    const seen = new Set<string>();
    for (const usage of entry.usedIn!) {
      if (seen.has(usage.noteId)) continue;
      seen.add(usage.noteId);
      const noteLabel = usage.noteTitle.length > 18 ? usage.noteTitle.slice(0, 16) + "…" : usage.noteTitle;
      elements.push({
        data: {
          id: usage.noteId,
          label: noteLabel,
          color: NOTE_NODE_COLOR,
          borderColor: NOTE_BORDER,
          size: 32,
        },
        classes: "note-node",
      });
      elements.push({
        data: {
          id: `${entry.id}->${usage.noteId}`,
          source: entry.id,
          target: usage.noteId,
        },
      });
    }

    if (cyRef.current) cyRef.current.destroy();

    const cy = cytoscape({
      container: graphRef.current,
      elements,
      style: graphStyle,
      layout: { name: "preset" },
      ...GRAPH_INIT_OPTIONS,
      // 小さなグラフなので引きすぎないよう下限を上げる
      minZoom: 0.3,
      maxZoom: 3,
    });

    const layout = cy.layout({
      name: "fcose",
      animate: true,
      animationDuration: 600,
      animationEasing: "ease-out-cubic" as any,
      quality: "default",
      randomize: true,
      nodeRepulsion: 5000,
      idealEdgeLength: 100,
      edgeElasticity: 0.45,
      gravity: 0.3,
      nodeSeparation: 60,
      padding: 30,
    } as any);
    layout.on("layoutstop", () => cy.fit(undefined, 20));
    layout.run();

    cy.on("mouseover", "node.note-node", (evt) => {
      evt.target.addClass("hover");
      graphRef.current!.style.cursor = "pointer";
    });
    cy.on("mouseout", "node.note-node", () => {
      cy.nodes().removeClass("hover");
      graphRef.current!.style.cursor = "default";
    });

    // ノートノードクリックでナビゲーション
    cy.on("tap", "node.note-node", (evt) => {
      handleNavigate(evt.target.id());
    });

    cyRef.current = cy;

    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [entry, hasUsages, handleNavigate]);

  // ESC で閉じる
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <div
      className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/50`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-background border border-border rounded-lg shadow-2xl w-[90vw] max-w-4xl h-[60vh] flex flex-col overflow-hidden">
        {/* ヘッダー */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold text-foreground truncate">
              {t("memo.title")}
            </h2>
            <span className="text-[10px] text-muted-foreground shrink-0">
              {t("memo.created")}: {formatDateTime(entry.createdAt)}
            </span>
            {entry.modifiedAt && (
              <span className="text-[10px] text-muted-foreground shrink-0">
                {t("memo.modified")}: {formatDateTime(entry.modifiedAt)}
              </span>
            )}
            {hasUsages && (
              <span className="text-[10px] text-muted-foreground shrink-0">
                {t("memo.usedCount", { count: String(entry.usedIn!.length) })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {onArchive && (
              <button
                onClick={() => { onArchive(); onClose(); }}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
              >
                <Archive size={13} />
                {t("memo.archive")}
              </button>
            )}
            {onDelete && (
              <button
                onClick={() => { onDelete(); onClose(); }}
                className="text-xs text-muted-foreground hover:text-destructive transition-colors"
              >
                {t("common.delete")}
              </button>
            )}
            <button
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none px-1"
            >
              ✕
            </button>
          </div>
        </div>

        {/* コンテンツ: 左 メモ本文 / 右 グラフ */}
        <div className="flex-1 flex overflow-hidden">
          {/* 左: メモ本文 */}
          <div className={`flex flex-col p-6 bg-muted/30 overflow-auto ${hasRightPanel ? "w-1/2 border-r border-border" : "w-full"}`}>
            {editing ? (
              <div className="flex-1 flex flex-col gap-2">
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  autoFocus
                  className="flex-1 w-full resize-none bg-background border border-border rounded-md p-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => { setEditing(false); setEditText(entry.text); }}
                    className="px-3 py-1 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    onClick={handleSaveEdit}
                    className="px-3 py-1 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
                  >
                    {t("common.save")}
                  </button>
                </div>
              </div>
            ) : (
              <p
                className={`text-sm text-foreground whitespace-pre-wrap ${onEdit ? "cursor-pointer hover:bg-muted/50 rounded p-2 -m-2 transition-colors" : ""}`}
                onClick={() => { if (onEdit) setEditing(true); }}
                data-tooltip={onEdit ? t("memo.clickToEdit") : undefined}
              >
                {entry.text}
              </p>
            )}
            {!editing && sources.length > 0 && (
              <div className="mt-4 pt-3 border-t border-border">
                <div className="text-[11px] font-medium text-muted-foreground mb-1.5">{t("memo.colSource")}</div>
                <div className="flex flex-col gap-1">
                  {sources.map((source, i) => (
                    <MemoSourceLine
                      key={i}
                      source={source}
                      onOpen={onOpenSource ? () => { onClose(); onOpenSource(source); } : undefined}
                    />
                  ))}
                </div>
              </div>
            )}
            {!editing && (entry.knowledgedInto?.length ?? 0) > 0 && (
              <div className="mt-4 pt-3 border-t border-border">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-primary mb-1.5">
                  <BookOpen size={12} />
                  {t("memo.knowledgedInto")}
                </div>
                <div className="flex flex-col gap-1">
                  {entry.knowledgedInto!.map((k) => (
                    <button
                      key={k.noteId}
                      onClick={() => handleNavigate(k.noteId)}
                      className="text-left text-xs text-foreground hover:text-primary hover:underline truncate transition-colors"
                      title={k.noteTitle}
                    >
                      → {k.noteTitle}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 右: タブ切り替え（ネットワーク / 履歴） */}
          {hasRightPanel && (
            <div className="w-1/2 flex flex-col">
              {/* タブヘッダー */}
              <div className="flex items-center border-b border-border">
                {hasUsages && (
                  <button
                    onClick={() => setRightTab("network")}
                    className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors border-b-2 ${
                      rightTab === "network"
                        ? "border-primary text-primary"
                        : "border-transparent text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Network size={13} />
                    {t("memo.tabNetwork")}
                  </button>
                )}
                {hasHistory && (
                  <button
                    onClick={() => setRightTab("history")}
                    className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors border-b-2 ${
                      rightTab === "history"
                        ? "border-primary text-primary"
                        : "border-transparent text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <History size={13} />
                    {t("memo.tabHistory")}
                  </button>
                )}
              </div>

              {/* タブコンテンツ: ネットワーク */}
              {rightTab === "network" && hasUsages && (
                <>
                  <div className="px-4 py-2 border-b border-border flex items-center gap-3 text-[10px] text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-sm"
                        style={{ backgroundColor: MEMO_NODE_COLOR, transform: "rotate(45deg)" }}
                      />
                      {t("memo.title")}
                    </span>
                    <span className="flex items-center gap-1">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: NOTE_NODE_COLOR }}
                      />
                      {t("nav.noteColumn")}
                    </span>
                    <span className="ml-auto">{t("asset.clickToNavigate")}</span>
                  </div>
                  <div ref={graphRef} className="flex-1" style={{ background: GRAPH_BG_COLOR }} />
                </>
              )}

              {/* タブコンテンツ: 編集履歴 */}
              {rightTab === "history" && hasHistory && (
                <div className="flex-1 overflow-auto p-4">
                  <div className="space-y-3">
                    {[...entry.editHistory!].reverse().map((record, i, arr) => {
                      // 次の（時系列で前の）テキストと比較して差分を表示
                      const nextText = i < arr.length - 1 ? arr[i + 1].previousText : entry.text;
                      return (
                        <div key={i} className="border-l-2 border-border pl-3 py-1">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-[10px] font-medium text-muted-foreground">
                              {formatDateTime(record.editedAt)}
                            </span>
                            <span className="text-[10px] text-blue-600/70 dark:text-blue-400/70">
                              ~{t("history.type.edit")}
                            </span>
                          </div>
                          <div className="text-[11px] space-y-0.5">
                            <div className="text-red-600/70 dark:text-red-400/70 line-through whitespace-pre-wrap line-clamp-3">
                              {record.previousText}
                            </div>
                            <div className="text-foreground/70 whitespace-pre-wrap line-clamp-3">
                              {nextText}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── メモカード ──

function MemoCard({
  entry,
  index,
  selected,
  showCheckbox,
  onCheckboxMouseDown,
  onMouseEnter,
  onOpenDetail,
  onInsert,
  onDelete,
  onArchive,
  onOpenKnowledged,
  insertDisabled,
  source,
}: {
  entry: CaptureEntry;
  /** 付け先（いちばん具体的なもの）。付け先が無いメモには何も出さない */
  source?: MemoSourceView;
  /** captures 内での位置。範囲選択（useRangeSelect）が行番号として使う */
  index: number;
  /** このタイルが選択中か */
  selected: boolean;
  /** 何か 1 件でも選択中か。選択中は全タイルのチェックボックスを出しっぱなしにする */
  showCheckbox: boolean;
  onCheckboxMouseDown: (e: ReactMouseEvent, index: number) => void;
  /** ドラッグ範囲選択の伸長。list 行の onRowMouseEnter と同じ役割 */
  onMouseEnter: (index: number) => void;
  onOpenDetail: () => void;
  onInsert?: () => void;
  onDelete?: () => void;
  onArchive?: () => void;
  /** ナレッジ化先ノートを開く（Knowledge 化済みのメモのみ） */
  onOpenKnowledged?: () => void;
  insertDisabled?: boolean;
}) {
  const t = useT();
  const usedCount = entry.usedIn?.length ?? 0;
  const knowledgedCount = entry.knowledgedInto?.length ?? 0;

  return (
    <div
      className={`bg-card border rounded-lg p-4 group relative flex flex-col hover:border-primary/30 transition-colors cursor-pointer [@media(hover:none)]:pt-11 ${
        selected ? "border-primary" : "border-border"
      }`}
      onMouseEnter={() => onMouseEnter(index)}
      onClick={onOpenDetail}
    >
      {/* 左上チェックボックス（list 行の td と同じ作法）。
          未選択かつ非ホバーのときだけ消して本文を邪魔しない。
          8pt 格子の --space-2（8px）で角から離す（素材のタイルと同じ）。
          素材と違って下は本文なので、本文の 1 行目をこの分だけ字下げして重ねない（下の <p> の indent-3）。
          input 自体は pointer-events-none にして、mousedown を包む要素で拾う
          （距離ゼロでも即トグル + そのままドラッグで範囲選択に入るため） */}
      <div
        className={`gph-touch-show gph-touch-target absolute top-2 left-2 z-10 rounded bg-card cursor-pointer transition-opacity ${
          selected || showCheckbox ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
        data-tooltip={t("memo.dragToRangeSelect")}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => onCheckboxMouseDown(e, index)}
      >
        <input
          type="checkbox"
          checked={selected}
          readOnly
          tabIndex={-1}
          className="w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none block"
        />
      </div>
      {/* indent-3: チェック（左 8px + 幅 14px）の右端から 6px 空けて 1 行目を始める。
          選択中だけ字下げするとホバーのたびに折り返しが変わるので、常に空けておく */}
      <ExpandableMemoText text={entry.text} variant="card" textClassName="indent-3" />
      {/* フォルダと下の行はカードの下端に寄せる（本文の長さが違っても、同じ段のカードで位置が揃う） */}
      <div className="mt-auto">
        {/* 付け先。カードを押すと詳細が開くので、ここでは押せなくする（開くのは詳細から） */}
        {source && <MemoSourceLine source={source} className="mb-2" />}
        {/* 入っているフォルダ。素材と違って導出は無いので、全部が手で入れた分 */}
        {(entry.noteContexts?.length ?? 0) > 0 && (
          <div className="flex flex-wrap gap-1 mb-2">
            {entry.noteContexts?.map((value) => (
              <ContextBadge key={value} value={value} />
            ))}
          </div>
        )}
        {/* 下の行は「いつ・使用数・ナレッジ」と「リアクション」だけ。
            カードの幅の下限（220px）でも 1 行に収まるよう、hover で出る操作はこの行に置かない
            （見えない間も幅を取り、使用数が 1 文字ずつ縦に折り返していた）。
            それでも入らない幅では、文字を割らずにリアクションを次の行へ送る */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {/* カードは幅が狭いので年月日だけ。時刻はツールチップで見る */}
            <span
              className="text-[10px] text-muted-foreground whitespace-nowrap shrink-0"
              data-tooltip={formatDateTime(entry.createdAt)}
            >
              {formatDate(entry.createdAt)}
            </span>
            {usedCount > 0 && (
              // リスト表示の「使用」列と同じ印（文字で書くと下の行が 1 行に収まらない）
              <span className="inline-flex items-center" data-tooltip={t("memo.usedCount", { count: String(usedCount) })}>
                <LinkCountBadge direction="incoming" count={usedCount} />
              </span>
            )}
            {knowledgedCount > 0 && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onOpenKnowledged?.(); }}
                disabled={!onOpenKnowledged}
                data-tooltip={
                  knowledgedCount === 1
                    ? t("knowledge.inKnowledge")
                    : t("knowledge.inKnowledgeCount", { count: String(knowledgedCount) })
                }
                aria-label={
                  knowledgedCount === 1
                    ? t("knowledge.inKnowledge")
                    : t("knowledge.inKnowledgeCount", { count: String(knowledgedCount) })
                }
                className="inline-flex items-center justify-center text-primary hover:text-primary/80 transition-colors disabled:cursor-default"
              >
                <BookOpen size={12} />
                {knowledgedCount > 1 && (
                  <span className="ml-0.5 text-[10px] font-semibold">{knowledgedCount}</span>
                )}
              </button>
            )}
          </div>
          {/* リアクションは常に見える（付いていないメモでも薄く） */}
          <div className="flex items-center gap-1 ml-auto">
            <MemoRowReactions captureId={entry.id} />
          </div>
        </div>
      </div>
      {/* ほかの操作は hover のときだけ、右上に重ねて出す（左上のチェックと対）。
          下の行に並べると幅を取るので、本文の上に bg-card の小さな帯で出す */}
      <div
        className="gph-touch-show gph-touch-actions absolute top-2 right-2 z-10 flex items-center gap-1 rounded bg-card shadow-sm border border-border/60 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity"
        onClick={(e) => e.stopPropagation()}
      >
          {onInsert && (
            <button
              onClick={(e) => { e.stopPropagation(); onInsert(); }}
              disabled={insertDisabled}
              className="gph-touch-target p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
              data-tooltip={t("memo.insert")}
              aria-label={t("memo.insert")}
            >
              <ClipboardCopy size={14} />
            </button>
          )}
          {onArchive && (
            <button
              onClick={(e) => { e.stopPropagation(); onArchive(); }}
              className="gph-touch-target p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
              data-tooltip={t("memo.archive")}
              aria-label={t("memo.archive")}
            >
              <Archive size={14} />
            </button>
          )}
          {onDelete && (
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(); }}
              className="gph-touch-target p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
              data-tooltip={t("common.delete")}
              aria-label={t("common.delete")}
            >
              <Trash2 size={14} />
            </button>
          )}
      </div>
    </div>
  );
}

/** メモのリアクションのボタン。リアクションを付けられない保存先では何も出さない */
function MemoRowReactions({ captureId }: { captureId: string }) {
  const [value, toggle] = useReaction(reactionTargetForMemo(captureId), "list");
  if (!reactionsAvailable()) return null;
  return <ReactionButtons value={value} onToggle={toggle} />;
}

// ── 挿入確認ダイアログ ──

function InsertConfirmDialog({
  onInsertAndKeep,
  onInsertAndDelete,
  onCancel,
}: {
  onInsertAndKeep: () => void;
  onInsertAndDelete: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-sm w-full mx-4">
        <h3 className="text-sm font-semibold text-foreground mb-2">
          {t("memo.insertConfirmTitle")}
        </h3>
        <p className="text-xs text-muted-foreground mb-4">
          {t("memo.insertConfirmMessage")}
        </p>
        <div className="flex flex-col gap-2">
          <button
            onClick={onInsertAndKeep}
            className="w-full px-3 py-2 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
          >
            {t("memo.insertAndKeep")}
          </button>
          <button
            onClick={onInsertAndDelete}
            className="w-full px-3 py-2 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors"
          >
            {t("memo.insertAndDelete")}
          </button>
          <button
            onClick={onCancel}
            className="w-full px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── メインコンポーネント ──

export function MemoGalleryView({
  captureIndex,
  loading,
  onBack,
  onInsertMemo,
  onDeleteMemo,
  onMemoDeleted,
  onEditMemo,
  onNavigateNote,
  insertDisabled,
  onCreateMemo,
  creating,
  onKnowledgeMemos,
  onArchiveMemo,
  onEditMemoContexts,
  noteFolders,
  sourceLookup = NO_SOURCE_LOOKUP,
  onOpenSource,
  connectionsOnly = false,
}: {
  /** 残したつながりだけを並べる（左ナビの「つながり」から開いたとき） */
  connectionsOnly?: boolean;
  captureIndex: CaptureIndex | null;
  loading: boolean;
  onBack: () => void;
  onInsertMemo?: (captureId: string, text: string, deleteAfter: boolean) => void;
  onDeleteMemo?: (captureId: string) => void;
  /** 1 件だけ削除した（まとめて削除では呼ばない）。「元に戻す」を出すのに使う */
  onMemoDeleted?: (captureId: string) => void;
  onEditMemo?: (captureId: string, newText: string) => void;
  onNavigateNote?: (noteId: string) => void;
  insertDisabled?: boolean;
  /** 新規メモ作成（PC からの直接入力） */
  onCreateMemo?: (text: string) => Promise<unknown>;
  creating?: boolean;
  /**
   * 選択メモを Knowledge 化する（list モードの一括バーから呼ぶ）。
   * ノートは作らず、メモ本文を直接 ingest パイプラインに流す（呼び出し側で配線）。
   * 由来は "memo:<captureId>"（external-source.ts 規約）として wiki に残る。
   * AI 未接続時は undefined を渡してボタンを隠す。
   */
  onKnowledgeMemos?: (captureIds: string[]) => void;
  /** メモをアーカイブする（gallery / list / 詳細 / 一括バーから呼ぶ） */
  onArchiveMemo?: (captureId: string) => void;
  /**
   * メモ（複数可）のフォルダを付け外しする。渡されたときだけ付与 UI を出す。
   * 値でなく編集（関数）を渡し、保存側が最新の値に当てる（続けて付け外ししても古い値で上書きしない）
   */
  onEditMemoContexts?: (captureIds: readonly string[], edit: CaptureContextsEdit) => Promise<void> | void;
  /** フォルダの候補（ノート側で使われている名前 + 空フォルダ） */
  noteFolders?: readonly string[];
  /** 付け先の今の名前を引く。無ければ保存時の写し・種類の名前で出す */
  sourceLookup?: MemoSourceLookup;
  /** 付け先を開く（詳細から） */
  onOpenSource?: (source: MemoSourceView) => void;
}) {
  const t = useT();
  // アーカイブ・ゴミ箱を除いた active なメモのみ一覧に表示する
  const [folderFilter, setFolderFilter] = useState<string[]>([]);
  const [folderFilterOpen, setFolderFilterOpen] = useState(false);
  const [folderFilterPos, setFolderFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const folderFilterBtnRef = useRef<HTMLButtonElement>(null);
  // 出どころで絞る（付け先なし / ノート / 素材 / 紙の書き込み。複数選択は OR）。フォルダの絞り込みと同じ FilterPopup
  const [originFilter, setOriginFilter] = useState<string[]>([]);
  const [originFilterOpen, setOriginFilterOpen] = useState(false);
  const [originFilterPos, setOriginFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const originFilterBtnRef = useRef<HTMLButtonElement>(null);
  // リアクションで絞る（ワクワク / 納得。複数選択は OR）。フォルダの絞り込みと同じ FilterPopup
  const [reactionFilter, setReactionFilter] = useState<string[]>([]);
  const [reactionFilterOpen, setReactionFilterOpen] = useState(false);
  const [reactionFilterPos, setReactionFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const reactionFilterBtnRef = useRef<HTMLButtonElement>(null);
  const reactions = useReactions();
  // 絞り込んでいないときは、リアクションを押すたびに一覧を作り直さない
  const reactionsForFilter = reactionFilter.length > 0 ? reactions : NO_REACTIONS;
  const showReactions = reactionsAvailable();
  const reactionFilterOptions = useMemo<FilterOption[]>(
    () => [
      { value: "convinced", label: t("reaction.convinced") },
      { value: "spark", label: t("reaction.spark") },
    ],
    [t],
  );
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignPos, setAssignPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const [assignApplied, setAssignApplied] = useState<string[]>([]);
  const allCaptures = useMemo(
    () => (captureIndex ? getActiveCaptures(captureIndex) : []),
    [captureIndex],
  );
  // フォルダで絞る。UNFILED_PATH は「どのフォルダにも入っていない」を表す特別な値
  // 「使用」は、このメモを挿入したノートの数（ノート一覧・ナレッジ一覧の被参照にあたる）。
  // ナレッジ化は別の列（本アイコン）に出て、ここには数えない — もと・派生の関係を参照に
  // 数えない、という 2 つの一覧と同じ規則。どのメモにも値が無いときは列ごと出さない
  // （絞り込む前の全件で決める。絞り込みで列が出入りしないように）
  const showUsedColumn = useMemo(
    () => allCaptures.length === 0 || allCaptures.some((c) => (c.usedIn?.length ?? 0) > 0),
    [allCaptures],
  );
  // 付け先の列も同じ規則 — どのメモにも付け先が無いときは出さない
  const showSourceColumn = useMemo(
    () => allCaptures.some((c) => c.sourceAsset || c.sourceNote || c.sourceEdge),
    [allCaptures],
  );
  // 付け先は全件ぶんまとめて引く（チェックやホバーの再描画のたびに索引を引き直さない）
  const sourcesById = useMemo(
    () => new Map(allCaptures.map((c) => [c.id, memoSources(c, sourceLookup)])),
    // t: 言語を切り替えたら、種類の名前などの文言も作り直す
    [allCaptures, sourceLookup, t],
  );
  const sourcesOf = (entry: CaptureEntry) => sourcesById.get(entry.id) ?? [];
  // 残したつながり（左ナビの「つながり」から開いたときに並べる）
  const { connections } = useMemoConnections();
  const connectSources = useMemoConnectSources();
  const connectNoteIndex = connectSources?.noteIndex;
  const connectionItems = useMemo<MemoConnectionListItem[]>(() => {
    const byId = new Map((captureIndex?.captures ?? []).map((c) => [c.id, c] as const));
    const cell = (id: string) => {
      const noteId = connectedNoteId(id);
      if (noteId !== null) {
        const note = findConnectedNote(connectNoteIndex, noteId);
        return note ? { id, kind: "note" as const, text: note.title, createdAt: note.modifiedAt } : null;
      }
      const entry = byId.get(id);
      if (!entry || entry.deletedAt) return null;
      return { id, text: entry.text, createdAt: entry.createdAt, source: sourcesById.get(id)?.[0] };
    };
    return Object.entries(connections)
      .map(([key, rec]) => ({ key, a: cell(rec.a), b: cell(rec.b), keptAt: rec.at, note: rec.note }))
      .sort((x, y) => y.keptAt.localeCompare(x.keptAt));
  }, [captureIndex, connections, sourcesById, connectNoteIndex]);
  const showConnections = connectionsOnly;
  // フォルダの列も同じ規則 — どのメモもフォルダに入っていないときは出さない。
  // ギャラリー表示のカードと同じ印（ContextBadge）で、ノート一覧のフォルダ列と同じ位置に置く
  const showFolderColumn = useMemo(
    () => allCaptures.some((c) => (c.noteContexts?.length ?? 0) > 0),
    [allCaptures],
  );

  const captures = useMemo(() => {
    let result = allCaptures;
    if (folderFilter.length > 0) {
      const wantsUnfiled = folderFilter.includes(UNFILED_PATH);
      const wanted = new Set(
        folderFilter.filter((v) => v !== UNFILED_PATH).map((v) => v.toLowerCase()),
      );
      result = result.filter((c) => {
        const folders = c.noteContexts ?? [];
        if (wantsUnfiled && folders.length === 0) return true;
        return folders.some((v) => wanted.has(v.trim().toLowerCase()));
      });
    }
    // 出どころ・リアクションの絞り込み（フォルダの絞り込みと AND）
    result = filterByMemoOrigin(result, originFilter);
    return filterByReactions(result, (c) => reactionTargetForMemo(c.id), reactionsForFilter, reactionFilter);
  }, [allCaptures, folderFilter, originFilter, reactionsForFilter, reactionFilter]);
  // 出どころの選択肢。0 件の分類は出さない（紙の書き込みを使っていない人に「紙の書き込み」を見せない）
  const originFilterOptions = useMemo<FilterOption[]>(() => {
    const counts = countMemoOrigins(allCaptures);
    return MEMO_ORIGINS.filter((o) => (counts.get(o) ?? 0) > 0 || originFilter.includes(o)).map((o) => ({
      value: o,
      label: t(`memo.origin.${o}`),
      count: counts.get(o) ?? 0,
    }));
  }, [allCaptures, originFilter, t]);
  // 絞り込みの選択肢は、絞る前の全件から数える（絞った後だと自分以外が消える）
  const folderFilterOptions = useMemo<FilterOption[]>(() => {
    const options: FilterOption[] = aggregateNoteContexts(allCaptures).map(({ value, count }) => ({
      value,
      label: value,
      count,
      icon: (
        <span
          className="block w-2.5 h-2.5 rounded-full"
          style={{ backgroundColor: `hsl(${noteContextHue(value)} 45% 45%)` }}
        />
      ),
    }));
    const unfiled = allCaptures.filter((c) => (c.noteContexts?.length ?? 0) === 0).length;
    if (unfiled > 0) options.push({ value: UNFILED_PATH, label: t("nav.unfiled"), count: unfiled });
    return options;
  }, [allCaptures, t]);
  // 付与ピッカーの候補。メモが既に使っている分と、ノート側のフォルダを混ぜる
  const assignSuggestions = useMemo(
    () =>
      aggregateNoteContexts([
        ...allCaptures,
        ...(noteFolders ?? []).map((value) => ({ noteContexts: [value] })),
      ]),
    [allCaptures, noteFolders],
  );
  const [pendingInsert, setPendingInsert] = useState<{ id: string; text: string } | null>(null);
  const [detailEntry, setDetailEntry] = useState<CaptureEntry | null>(null);
  const [showCaptureDialog, setShowCaptureDialog] = useState(false);

  // ビュー切替（gallery / list）— localStorage に永続化（AssetGalleryView と同パターン）
  const [viewMode, setViewMode] = useState<"gallery" | "list">(() => {
    try {
      const v = typeof localStorage !== "undefined" ? localStorage.getItem("graphium:memoViewMode") : null;
      return v === "list" ? "list" : "gallery";
    } catch {
      return "gallery";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("graphium:memoViewMode", viewMode);
    } catch {
      // no-op
    }
  }, [viewMode]);

  // 複数選択（gallery / list 共通）。表示モードを切り替えても選択は保つ
  // — 同じメモを見る角度が変わるだけで、選んだものが変わるわけではない
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // captures が変わったら、もう存在しない id を選択から除外（個別削除との整合）
  useEffect(() => {
    setSelectedIds((prev) => {
      const valid = new Set<string>();
      const liveIds = new Set(captures.map((c) => c.id));
      for (const id of prev) if (liveIds.has(id)) valid.add(id);
      return valid.size === prev.size ? prev : valid;
    });
  }, [captures]);

  // captures の順序付き ID（範囲選択用）
  const orderedIds = useMemo(() => captures.map((e) => e.id), [captures]);
  const range = useRangeSelect(orderedIds, selectedIds, setSelectedIds);
  const allSelected = captures.length > 0 && captures.every((e) => selectedIds.has(e.id));
  const someSelected = selectedIds.size > 0;
  const toggleSelectAll = useCallback(() => {
    const ids = captures.map((e) => e.id);
    if (ids.every((id) => selectedIds.has(id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(ids));
    }
  }, [captures, selectedIds]);

  // 選択中のメモが挿入されているノート数（重複除外）
  const selectedRefNoteCount = useMemo(() => {
    const noteIds = new Set<string>();
    for (const e of captures) {
      if (!selectedIds.has(e.id)) continue;
      for (const u of e.usedIn ?? []) noteIds.add(u.noteId);
    }
    return noteIds.size;
  }, [captures, selectedIds]);

  const handleCreateSubmit = useCallback(
    async (text: string) => {
      if (!onCreateMemo) return;
      await onCreateMemo(text);
      setShowCaptureDialog(false);
    },
    [onCreateMemo]
  );

  const handleInsertAndKeep = useCallback(() => {
    if (!pendingInsert || !onInsertMemo) return;
    onInsertMemo(pendingInsert.id, pendingInsert.text, false);
    setPendingInsert(null);
  }, [pendingInsert, onInsertMemo]);

  const handleInsertAndDelete = useCallback(() => {
    if (!pendingInsert || !onInsertMemo) return;
    onInsertMemo(pendingInsert.id, pendingInsert.text, true);
    setPendingInsert(null);
  }, [pendingInsert, onInsertMemo]);

  /** 1 件の削除（カード・行・詳細）。確認はせず、呼び出し側が「元に戻す」を出す */
  const deleteOne = async (captureId: string) => {
    await onDeleteMemo?.(captureId);
    onMemoDeleted?.(captureId);
  };

  const handleBulkDeleteConfirm = useCallback(async () => {
    if (!onDeleteMemo || selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      // 順次削除（並列だと captureIndex の race が起きうる）
      for (const id of selectedIds) {
        await onDeleteMemo(id);
      }
      setSelectedIds(new Set());
    } finally {
      setBulkDeleting(false);
      setBulkDeleteOpen(false);
    }
  }, [selectedIds, onDeleteMemo]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {/* ヘッダー */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border">
        <button
          onClick={onBack}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          {t("common.back")}
        </button>
        <h1 className="text-base font-semibold text-foreground">{showConnections ? t("memoConnection.listHeading") : t("memo.title")}</h1>
        <span className="text-xs text-muted-foreground">
          {loading ? t("common.loading") : t("memo.count", { count: String(showConnections ? connectionItems.length : captures.length) })}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {/* gallery モードの「すべて選択」。list は列ヘッダのチェックボックスが担う */}
          {!showConnections && viewMode === "gallery" && captures.length > 0 && (
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleSelectAll}
              className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
              aria-label={allSelected ? t("memo.deselectAll") : t("memo.selectAll")}
              data-tooltip={allSelected ? t("memo.deselectAll") : t("memo.selectAll")}
            />
          )}
          {/* 絞り込みと表示の切り替えはメモの一覧のもの。残したつながりを並べている間は出さない */}
          {!showConnections && (<>
          {/* フォルダで絞る。素材ギャラリーと同じ FilterPopup */}
          <button
            ref={folderFilterBtnRef}
            onClick={() => {
              const rect = folderFilterBtnRef.current?.getBoundingClientRect();
              if (rect) setFolderFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
              setFolderFilterOpen((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded border transition-colors ${
              folderFilter.length > 0
                ? "border-primary/40 text-primary bg-primary/10"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
            data-tooltip={t("nav.folders")}
            aria-label={t("nav.folders")}
          >
            <Folder size={12} />
            {folderFilter.length > 0 && <span>{folderFilter.length}</span>}
          </button>
          {/* 出どころで絞る（付け先なし・ノート・素材・紙の書き込み） */}
          <button
            ref={originFilterBtnRef}
            onClick={() => {
              const rect = originFilterBtnRef.current?.getBoundingClientRect();
              if (rect) setOriginFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
              setOriginFilterOpen((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded border transition-colors ${
              originFilter.length > 0
                ? "border-primary/40 text-primary bg-primary/10"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
            data-tooltip={t("memo.filterOrigin")}
            aria-label={t("memo.filterOrigin")}
          >
            <Link2 size={12} />
            {originFilter.length > 0 && <span>{originFilter.length}</span>}
          </button>
          {/* 印で絞る。印を付けられない保存先では出さない */}
          {showReactions && (
            <button
              ref={reactionFilterBtnRef}
              onClick={() => {
                const rect = reactionFilterBtnRef.current?.getBoundingClientRect();
                if (rect) setReactionFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                setReactionFilterOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded border transition-colors ${
                reactionFilter.length > 0
                  ? "border-primary/40 text-primary bg-primary/10"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
              data-tooltip={t("memo.filterReactions")}
              aria-label={t("memo.filterReactions")}
            >
              <SmilePlus size={12} />
              {reactionFilter.length > 0 && <span>{reactionFilter.length}</span>}
            </button>
          )}
          {/* ビュー切替 */}
          <div className="inline-flex rounded border border-border overflow-hidden">
            <button
              onClick={() => setViewMode("gallery")}
              data-tooltip={t("memo.viewGallery")}
              aria-label={t("memo.viewGallery")}
              aria-pressed={viewMode === "gallery"}
              className={`px-2 py-1 transition-colors ${
                viewMode === "gallery"
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid size={12} />
            </button>
            <button
              onClick={() => setViewMode("list")}
              data-tooltip={t("memo.viewList")}
              aria-label={t("memo.viewList")}
              aria-pressed={viewMode === "list"}
              className={`px-2 py-1 transition-colors border-l border-border ${
                viewMode === "list"
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <ListIcon size={12} />
            </button>
          </div>
          </>)}
          {onCreateMemo && (
            <button
              onClick={() => setShowCaptureDialog(true)}
              disabled={creating}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-60"
            >
              <Plus size={12} />
              {t("memo.new")}
            </button>
          )}
        </div>
      </div>

      {/* 挿入先のヒント */}
      {insertDisabled && captures.length > 0 && (
        <div className="px-6 py-2 bg-muted/50 border-b border-border">
          <p className="text-xs text-muted-foreground">{t("memo.insertHint")}</p>
        </div>
      )}

      {/* 一括アクションバー（gallery / list 共通。選択が 1 件でもあれば出す）。
          ギャラリー表示でしかメモを見ないユーザーが「ナレッジ化」等の一括操作に
          辿り着けない状態を解消するため、表示モードでは出し分けない */}
      {someSelected && (
        <BulkActionBar
          count={selectedIds.size}
          onClear={() => setSelectedIds(new Set())}
          primary={[
            ...(onEditMemoContexts ? [{
              id: "folders",
              label: t("bulk.folders"),
              icon: <Folder size={12} />,
              onClick: (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setAssignPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                // 開いた時点で「選択した全部に入っている」フォルダだけを既に付いた印にする
                const lists = [...selectedIds].map(
                  (id) => allCaptures.find((c) => c.id === id)?.noteContexts ?? [],
                );
                const common = lists.length
                  ? (lists[0] ?? []).filter((v) =>
                      lists.every((l) => l.some((x) => x.toLowerCase() === v.toLowerCase())),
                    )
                  : [];
                setAssignApplied(common);
                setAssignOpen(true);
              },
            } satisfies BulkAction] : []),
            ...(onKnowledgeMemos ? [{
              id: "knowledge",
              label: t("bulk.knowledge"),
              icon: <Bot size={12} />,
              tooltip: t("memo.knowledgeHint"),
              onClick: () => {
                onKnowledgeMemos([...selectedIds]);
                setSelectedIds(new Set());
              },
            } satisfies BulkAction] : []),
            ...(onArchiveMemo ? [{
              id: "archive",
              label: t("bulk.archive"),
              icon: <Archive size={12} />,
              onClick: () => {
                for (const id of selectedIds) onArchiveMemo(id);
                setSelectedIds(new Set());
              },
            } satisfies BulkAction] : []),
          ]}
          onDelete={onDeleteMemo ? () => setBulkDeleteOpen(true) : undefined}
          deleteLabel={t("memo.deleteSelected", { count: String(selectedIds.size) })}
        />
      )}

      {/* 一覧（gallery or list） */}
      <div className="flex-1 overflow-auto px-6 py-4">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          </div>
        ) : captures.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <StickyNote size={32} className="text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">{t("memo.emptyDesktop")}</p>
          </div>
        ) : showConnections ? (
          <MemoConnectionList
            items={connectionItems}
            onNoteChange={(key, note) => void setMemoConnectionNote(key, note)}
            onRemove={(key) => {
              const rec = connections[key];
              if (rec) void setMemoConnectionKept(rec.a, rec.b, false, "list");
            }}
            onOpen={(id) => {
              const noteId = connectedNoteId(id);
              if (noteId !== null) {
                connectSources?.openNote?.(noteId);
                return;
              }
              const entry = captureIndex?.captures.find((c) => c.id === id);
              if (entry) setDetailEntry(entry);
            }}
          />
        ) : viewMode === "gallery" ? (
          // 列数はビューポート幅でなく枠の幅で決める（サイドバー・右パネルで枠が狭まっても
          // カードが 1 行 9 文字ほどに縮まない）。カード幅の下限は 220px。
          // 素材の画像一覧と同じ書き方。モバイル（sm 未満）は従来どおり 2 列固定
          <div className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
            {captures.map((entry, index) => (
              <MemoCard
                key={entry.id}
                entry={entry}
                index={index}
                selected={selectedIds.has(entry.id)}
                showCheckbox={someSelected}
                onCheckboxMouseDown={range.onCheckboxMouseDown}
                onMouseEnter={range.onRowMouseEnter}
                onOpenDetail={() => {
                  // ドラッグ範囲選択の直後の click は開く操作にしない（list 行と同じ）
                  if (range.shouldSuppressClick()) return;
                  setDetailEntry(entry);
                }}
                onInsert={onInsertMemo ? () => setPendingInsert({ id: entry.id, text: entry.text }) : undefined}
                onDelete={onDeleteMemo ? () => deleteOne(entry.id) : undefined}
                onArchive={onArchiveMemo ? () => onArchiveMemo(entry.id) : undefined}
                onOpenKnowledged={
                  onNavigateNote && (entry.knowledgedInto?.length ?? 0) > 0
                    ? () => onNavigateNote(entry.knowledgedInto![0].noteId)
                    : undefined
                }
                insertDisabled={insertDisabled}
                source={sourcesOf(entry)[0]}
              />
            ))}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold bg-secondary text-secondary-foreground border-b border-border">
                <th className="py-2 px-2 w-[36px]">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
                    aria-label={allSelected ? t("memo.deselectAll") : t("memo.selectAll")}
                    data-tooltip={allSelected ? t("memo.deselectAll") : t("memo.selectAll")}
                  />
                </th>
                <th className="py-2 px-3">{t("memo.colText")}</th>
                {showSourceColumn && (
                  <th className="py-2 px-3 w-[200px]" data-tooltip={t("memo.colSourceTooltip")}>
                    {t("memo.colSource")}
                  </th>
                )}
                {showUsedColumn && (
                  <th className="py-2 px-2 w-[60px] text-center whitespace-nowrap" data-tooltip={t("memo.colUsedInTooltip")}>
                    {t("memo.colUsedIn")}
                  </th>
                )}
                {showFolderColumn && (
                  <th className="py-2 px-3 w-[150px]" data-tooltip={t("memo.colFolderTooltip")}>
                    {t("nav.noteContexts")}
                  </th>
                )}
                <th className="py-2 px-2 w-[60px] text-center" data-tooltip={t("nav.knowledgeColumn")}>
                  <span className="inline-flex items-center justify-center" aria-label={t("nav.knowledgeColumn")}>
                    <BookOpen size={14} />
                  </span>
                </th>
                {showReactions && (
                  <th className="py-2 px-2 w-[72px]" data-tooltip={t("memo.colReactions")}>
                    <span className="inline-flex items-center" aria-label={t("memo.colReactions")}>
                      <SmilePlus size={14} />
                    </span>
                  </th>
                )}
                <th className="py-2 pl-3 w-[126px] whitespace-nowrap">{t("memo.colDate")}</th>
                <th className="py-2 px-2 w-[72px]" />
              </tr>
            </thead>
            <tbody>
              {captures.map((entry, index) => {
                const isSelected = selectedIds.has(entry.id);
                const source = sourcesOf(entry)[0];
                const usedCount = entry.usedIn?.length ?? 0;
                const knowledgedCount = entry.knowledgedInto?.length ?? 0;
                return (
                  <tr
                    key={entry.id}
                    className={`border-b border-border/50 hover:bg-muted/50 transition-colors cursor-pointer group ${
                      isSelected ? "bg-primary/5" : ""
                    }`}
                    onMouseDown={(e) => range.onRowMouseDown(e, index)}
                    onMouseEnter={() => range.onRowMouseEnter(index)}
                    onClick={() => {
                      if (range.shouldSuppressClick()) return;
                      setDetailEntry(entry);
                    }}
                  >
                    <td
                      className="py-2 px-2 cursor-pointer"
                      data-tooltip={t("memo.dragToRangeSelect")}
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => range.onCheckboxMouseDown(e, index)}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        readOnly
                        tabIndex={-1}
                        className="w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none"
                      />
                    </td>
                    <td className="py-2 px-3 min-w-0">
                      <ExpandableMemoText text={entry.text} variant="row" />
                    </td>
                    {showSourceColumn && (
                      // max-w: 表の自動レイアウトで長い名前が列を広げないように切る
                      <td className="py-2 px-3 max-w-[200px]">
                        {source
                          ? <MemoSourceLine source={source} />
                          : <span className="text-muted-foreground/40 text-xs">—</span>}
                      </td>
                    )}
                    {showUsedColumn && (
                      <td className="py-2 px-2 text-center text-xs text-muted-foreground tabular-nums">
                        {usedCount > 0
                          ? <LinkCountBadge direction="incoming" count={usedCount} />
                          : <span className="text-muted-foreground/40">—</span>}
                      </td>
                    )}
                    {showFolderColumn && (
                      <td className="py-2 px-3">
                        {(entry.noteContexts?.length ?? 0) > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {entry.noteContexts!.map((value) => (
                              <ContextBadge key={value} value={value} />
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground/40 text-xs">—</span>
                        )}
                      </td>
                    )}
                    <td className="py-2 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                      {knowledgedCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => onNavigateNote?.(entry.knowledgedInto![0].noteId)}
                          disabled={!onNavigateNote}
                          data-tooltip={
                            knowledgedCount === 1
                              ? t("knowledge.inKnowledge")
                              : t("knowledge.inKnowledgeCount", { count: String(knowledgedCount) })
                          }
                          aria-label={
                            knowledgedCount === 1
                              ? t("knowledge.inKnowledge")
                              : t("knowledge.inKnowledgeCount", { count: String(knowledgedCount) })
                          }
                          className="inline-flex items-center justify-center text-primary hover:text-primary/80 transition-colors disabled:cursor-default"
                        >
                          <BookOpen size={14} />
                          {knowledgedCount > 1 && (
                            <span className="ml-0.5 text-[10px] font-semibold">{knowledgedCount}</span>
                          )}
                        </button>
                      ) : (
                        <span className="text-muted-foreground/40 text-xs">—</span>
                      )}
                    </td>
                    {showReactions && (
                      <td className="py-1 px-2" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
                        <MemoRowReactions captureId={entry.id} />
                      </td>
                    )}
                    <td className="py-2 pl-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
                      <div className="gph-touch-actions flex items-center justify-end gap-1">
                        {onArchiveMemo && (
                          <button
                            onClick={() => onArchiveMemo(entry.id)}
                            className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-primary transition-all p-1"
                            data-tooltip={t("memo.archive")}
                            aria-label={t("memo.archive")}
                          >
                            <Archive size={13} />
                          </button>
                        )}
                        {onDeleteMemo && (
                          <button
                            onClick={() => deleteOne(entry.id)}
                            className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all text-xs p-1"
                            data-tooltip={t("common.delete")}
                            aria-label={t("common.delete")}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 挿入確認ダイアログ */}
      {pendingInsert && (
        <InsertConfirmDialog
          onInsertAndKeep={handleInsertAndKeep}
          onInsertAndDelete={handleInsertAndDelete}
          onCancel={() => setPendingInsert(null)}
        />
      )}

      {/* メモ詳細モーダル */}
      {detailEntry && (
        <MemoDetailModal
          entry={detailEntry}
          sources={sourcesOf(detailEntry)}
          onOpenSource={onOpenSource}
          onClose={() => setDetailEntry(null)}
          onDelete={onDeleteMemo ? () => { deleteOne(detailEntry.id); setDetailEntry(null); } : undefined}
          onArchive={onArchiveMemo ? () => { onArchiveMemo(detailEntry.id); setDetailEntry(null); } : undefined}
          onNavigateNote={onNavigateNote}
          onEdit={onEditMemo ? (id, text) => { onEditMemo(id, text); setDetailEntry({ ...detailEntry, text }); } : undefined}
        />
      )}

      {/* 新規作成ダイアログ（デスクトップギャラリーは中央寄せの軽量モーダル） */}
      {showCaptureDialog && onCreateMemo && (
        <CaptureDialog
          variant="centered"
          onSubmit={handleCreateSubmit}
          onClose={() => setShowCaptureDialog(false)}
          submitting={creating ?? false}
        />
      )}

      {/* 一括削除確認ダイアログ */}
      {folderFilterOpen && (
        <FilterPopup
          position={folderFilterPos}
          onClose={() => setFolderFilterOpen(false)}
          title={t("nav.folders")}
          options={folderFilterOptions}
          selected={folderFilter}
          onChange={setFolderFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
        />
      )}
      {originFilterOpen && (
        <FilterPopup
          position={originFilterPos}
          onClose={() => setOriginFilterOpen(false)}
          title={t("memo.filterOrigin")}
          options={originFilterOptions}
          selected={originFilter}
          onChange={setOriginFilter}
          searchable={false}
          clearLabel={t("nav.clearFilter")}
        />
      )}
      {reactionFilterOpen && showReactions && (
        <FilterPopup
          position={reactionFilterPos}
          onClose={() => setReactionFilterOpen(false)}
          title={t("memo.filterReactions")}
          options={reactionFilterOptions}
          selected={reactionFilter}
          onChange={setReactionFilter}
          searchable={false}
          clearLabel={t("nav.clearFilter")}
        />
      )}
      {assignOpen && onEditMemoContexts && (
        <ContextTagPicker
          position={assignPos}
          onClose={() => setAssignOpen(false)}
          suggestions={assignSuggestions}
          selected={assignApplied}
          // 付け外しは選択中のメモすべてに、保存側の最新の値から当てる。チェックの印は
          // 保存を待たずにすぐ切り替える（待つと、保存中に押し直した操作が古い印のまま走る）
          onAdd={(value) => {
            // 既に入っているものはそのまま
            void onEditMemoContexts([...selectedIds], (prev) => addNoteContext(prev, value));
            setAssignApplied((prev) => (prev.includes(value) ? prev : [...prev, value]));
          }}
          onRemove={(value) => {
            void onEditMemoContexts([...selectedIds], (prev) => removeNoteContext(prev, value));
            setAssignApplied((prev) => prev.filter((v) => v !== value));
          }}
          onReplace={(from, to) => {
            void onEditMemoContexts([...selectedIds], (prev) => replaceNoteContext(prev, from, to));
            setAssignApplied((prev) => replaceNoteContext(prev, from, to) ?? []);
          }}
        />
      )}
      {bulkDeleteOpen && (
        <BulkDeleteConfirmDialog
          count={selectedIds.size}
          refNoteCount={selectedRefNoteCount}
          onConfirm={handleBulkDeleteConfirm}
          onCancel={() => setBulkDeleteOpen(false)}
          deleting={bulkDeleting}
        />
      )}
    </div>
  );
}
