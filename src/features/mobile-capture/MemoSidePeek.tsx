// メモのサイドピーク。メモの一覧（ギャラリー・リスト）でメモを押すと、一覧の横に開く。
//
// 素材・ノートのピークと同じ幅設定・同じ出方で、開いたまま次のメモを押して読み進められる。
// 上から、本文（その場で書き直せる）→ 日時とリアクション → フォルダ・付け先・ナレッジ化先・
// つなげた相手 → 使用先のグラフと編集履歴。

import { followGraphTheme, themedGraphStyle } from "../network-graph/graph-dark";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Archive, BookOpen, History, Network, Pencil, StickyNote, Trash2, X } from "lucide-react";
import cytoscape from "cytoscape";
import { IconButton } from "@/ui/icon-button";
import { ResizeHandle } from "../../components/ResizeHandle";
import { useIsDesktop } from "../../hooks/use-media-query";
import {
  SIDE_PEEK_DEFAULT_WIDTH_CAPPED,
  SIDE_PEEK_INLINE_MIN_WIDTH,
  useSidePeekWidth,
} from "../../hooks/use-resizable-width";
import { useT } from "../../i18n";
import { ensureCytoscapePlugins } from "../../lib/cytoscape-setup";
import { formatDateTime } from "../../lib/format-datetime";
import { MemoEditor, type EditMemoHandler } from "../asset-browser/MemoEditor";
import { ConnectedToMemo } from "../memo-connections/MemoConnectionsSection";
import {
  GRAPH_INIT_OPTIONS,
  baseEdgeStyle,
  baseNodeStyle,
  interactionStyles,
} from "../network-graph/graph-theme";
import { ContextBadge } from "../note-context/ContextBadge";
import type { CaptureEntry, CaptureIndex } from "./capture-store";
import { MemoReactions } from "./MemoReactions";
import { MemoSourceLine } from "./MemoSourceLine";
import type { MemoSourceView } from "./memo-source";

// fcose レイアウト登録
ensureCytoscapePlugins();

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

/** 使用先のグラフ（中心がメモ、まわりが挿入先のノート） */
function MemoUsageGraph({ entry, onNavigate }: { entry: CaptureEntry; onNavigate: (noteId: string) => void }) {
  const t = useT();
  const graphRef = useRef<HTMLDivElement>(null);
  // 親の再描画のたびにグラフを組み直さないよう、最新の関数は ref から読む
  const navigateRef = useRef(onNavigate);
  useEffect(() => {
    navigateRef.current = onNavigate;
  });

  useEffect(() => {
    if (!graphRef.current) return;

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
    for (const usage of entry.usedIn ?? []) {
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

    const cy = cytoscape({
      container: graphRef.current,
      elements,
      style: themedGraphStyle(graphStyle),
      layout: { name: "preset" },
      ...GRAPH_INIT_OPTIONS,
      // 小さなグラフなので引きすぎないよう下限を上げる
      minZoom: 0.3,
      maxZoom: 3,
    });
    followGraphTheme(cy, graphStyle);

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
    layout.on("layoutstop", () => {
      // 動いている間にピークを閉じた・別のメモへ移ったとき
      if (!cy.destroyed()) cy.fit(undefined, 20);
    });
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
    cy.on("tap", "node.note-node", (evt) => navigateRef.current(evt.target.id()));

    return () => cy.destroy();
  }, [entry.id, entry.text, entry.usedIn]);

  return (
    <>
      <div className="px-4 py-1.5 border-b border-border flex items-center gap-3 text-[10px] text-muted-foreground">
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
      <div ref={graphRef} className="flex-1 min-h-0" style={{ background: "var(--color-background)" }} />
    </>
  );
}

function EditHistoryList({ entry }: { entry: CaptureEntry }) {
  const t = useT();
  return (
    <div className="flex-1 min-h-0 overflow-auto p-4 space-y-3">
      {[...(entry.editHistory ?? [])].reverse().map((record, i, arr) => {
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
  );
}

function PeekSection({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-4 pt-3 border-t border-border">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground mb-1.5">{label}</div>
      {children}
    </div>
  );
}

export function MemoSidePeek({
  entry,
  captureIndex,
  sources,
  onOpenSource,
  onClose,
  onDelete,
  onArchive,
  onNavigateNote,
  onEdit,
}: {
  entry: CaptureEntry;
  captureIndex: CaptureIndex | null;
  /** 付け先（具体的なものから順）。全部を並べる */
  sources: MemoSourceView[];
  onOpenSource?: (source: MemoSourceView) => void;
  onClose: () => void;
  onDelete?: () => void;
  onArchive?: () => void;
  onNavigateNote?: (noteId: string) => void;
  /** 書き直し。失敗したら reject する（書きかけを残して欄の下で知らせる） */
  onEdit?: EditMemoHandler;
}) {
  const t = useT();
  const peekResize = useSidePeekWidth();
  // デスクトップは一覧の横に並べ、狭い画面では上に重ねる（素材のピークと同じ）
  const isDesktop = useIsDesktop();
  const hasUsages = (entry.usedIn?.length ?? 0) > 0;
  const hasHistory = (entry.editHistory?.length ?? 0) > 0;
  const [tab, setTab] = useState<"network" | "history">("network");
  const activeTab = tab === "network" ? (hasUsages ? "network" : "history") : hasHistory ? "history" : "network";
  const [editing, setEditing] = useState(false);

  const navigate = (noteId: string) => {
    onClose();
    onNavigateNote?.(noteId);
  };

  // ESC で閉じる。書き直している間は閉じない（欄の外にフォーカスがあると、直した文が消える）
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !editing) onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose, editing]);

  const containerStyle: CSSProperties = {
    background: "var(--color-card)",
    borderLeft: "1px solid var(--color-border-subtle)",
    display: "flex",
    flexDirection: "column",
    animation: "sidePeekSlideIn 0.2s ease-out",
    ...(isDesktop
      ? {
          position: "relative",
          height: "100%",
          flexShrink: 1,
          minWidth: SIDE_PEEK_INLINE_MIN_WIDTH,
          width: peekResize.widthStyle ?? SIDE_PEEK_DEFAULT_WIDTH_CAPPED,
        }
      : {
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: "min(100vw, 480px)",
          boxShadow: "-4px 0 24px rgba(0,0,0,0.08)",
          zIndex: 100,
        }),
  };

  const tabButton = (key: "network" | "history", Icon: typeof Network, label: string) => (
    <button
      onClick={() => setTab(key)}
      aria-pressed={activeTab === key}
      className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors border-b-2 ${
        activeTab === key
          ? "border-primary text-primary"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      <Icon size={13} />
      {label}
    </button>
  );

  const body = (
    <div data-side-peek data-test="memoSidePeek" style={containerStyle}>
      {isDesktop && (
        <ResizeHandle
          handleProps={peekResize.handleProps}
          isResizing={peekResize.isResizing}
          label={t("sidePeek.resizeHandle")}
        />
      )}
      <div
        className="flex items-center gap-1.5 px-3 py-2 shrink-0"
        style={{ borderBottom: "1px solid var(--color-border-subtle)", background: "var(--color-surface)" }}
      >
        <IconButton size="sm" aria-label={t("common.close")} data-tooltip={t("common.close")} onClick={onClose}>
          <X />
        </IconButton>
        <StickyNote size={14} className="shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="flex-1 min-w-0 truncate text-sm font-semibold text-foreground">{t("memo.title")}</h2>
        {onArchive && (
          <IconButton size="sm" aria-label={t("memo.archive")} data-tooltip={t("memo.archive")} onClick={onArchive}>
            <Archive />
          </IconButton>
        )}
        {onDelete && (
          <IconButton
            size="sm"
            aria-label={t("common.delete")}
            data-tooltip={t("common.delete")}
            className="hover:text-destructive"
            onClick={onDelete}
          >
            <Trash2 />
          </IconButton>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-auto px-5 py-4">
        <div className="text-sm leading-relaxed text-foreground whitespace-pre-wrap break-words">
          {editing && onEdit ? (
            <MemoEditor memo={entry} onEdit={onEdit} onClose={() => setEditing(false)} />
          ) : (
            entry.text
          )}
        </div>
        {/* 左に日時、右に操作（右パネルのメモの下の行と同じ並び） */}
        <div className="mt-3 flex items-end gap-2">
          <div className="flex-1 min-w-0 text-[11px] text-muted-foreground tabular-nums">
            <div>{t("memo.created")}: {formatDateTime(entry.createdAt)}</div>
            {entry.modifiedAt && <div>{t("memo.modified")}: {formatDateTime(entry.modifiedAt)}</div>}
          </div>
          <MemoReactions captureId={entry.id} via="peek" />
          {onEdit && !editing && (
            <IconButton
              size="sm"
              aria-label={t("memo.edit")}
              data-tooltip={t("memo.edit")}
              className="text-text-tertiary"
              onClick={() => setEditing(true)}
            >
              <Pencil />
            </IconButton>
          )}
        </div>

        {(entry.noteContexts?.length ?? 0) > 0 && (
          <PeekSection label={t("nav.noteContexts")}>
            <div className="flex flex-wrap gap-1">
              {entry.noteContexts!.map((value) => (
                <ContextBadge key={value} value={value} />
              ))}
            </div>
          </PeekSection>
        )}
        {sources.length > 0 && (
          <PeekSection label={t("memo.colSource")}>
            <div className="flex flex-col gap-1">
              {sources.map((source, i) => (
                <MemoSourceLine
                  key={i}
                  source={source}
                  onOpen={onOpenSource ? () => { onClose(); onOpenSource(source); } : undefined}
                />
              ))}
            </div>
          </PeekSection>
        )}
        {(entry.knowledgedInto?.length ?? 0) > 0 && (
          <PeekSection label={<><BookOpen size={12} />{t("memo.knowledgedInto")}</>}>
            <div className="flex flex-col gap-1">
              {entry.knowledgedInto!.map((k) => (
                <button
                  key={k.noteId}
                  onClick={() => navigate(k.noteId)}
                  className="text-left text-xs text-foreground hover:text-primary hover:underline truncate transition-colors"
                  title={k.noteTitle}
                >
                  → {k.noteTitle}
                </button>
              ))}
            </div>
          </PeekSection>
        )}
        <ConnectedToMemo memo={entry} captureIndex={captureIndex} />
      </div>

      {(hasUsages || hasHistory) && (
        <div className="flex flex-col shrink-0 h-[40%] max-h-[320px] border-t border-border">
          <div className="flex items-center border-b border-border shrink-0">
            {hasUsages && tabButton("network", Network, t("memo.tabNetwork"))}
            {hasHistory && tabButton("history", History, t("memo.tabHistory"))}
          </div>
          {activeTab === "network" ? (
            <MemoUsageGraph entry={entry} onNavigate={navigate} />
          ) : (
            <EditHistoryList entry={entry} />
          )}
        </div>
      )}
    </div>
  );

  return isDesktop ? body : createPortal(body, document.body);
}
