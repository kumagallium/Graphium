// 素材グラフパネル — 中心素材 + 利用ノート + 派生関係を Cytoscape で可視化
// 旧 MediaDetailModal から分離して、MaterialSidePeek / 右パネル / Full view 等で再利用できる
// 形にしたもの。表示するか自体は呼び出し側で判定する（showGraph 判定はこのコンポーネントの中）。

import { followGraphTheme, themedGraphStyle } from "../network-graph/graph-dark";
import { hiddenKnowledgeKinds } from "../settings/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, RotateCcw, X } from "lucide-react";
import cytoscape from "cytoscape";
import { ensureCytoscapePlugins } from "../../lib/cytoscape-setup";
import { assetGraphScope } from "../network-graph/graph-layout";
import { useGraphDataKey, useGraphRenderKey, useGraphStructureKey } from "../network-graph/graph-identity";
import { GraphSelectionHint } from "../network-graph/GraphSelectionHint";
import { fitAvoidingHint } from "../network-graph/fit-with-clearance";
import { GRAPH_INIT_OPTIONS } from "../network-graph/graph-theme";
import { applyZoomStyle } from "../network-graph/global-graph-stylesheet";
import { assetGraphLayoutParams, assetGraphStyle } from "./asset-graph-style";
import {
  applySavedPositions,
  attachCytoscapeLayoutPersistence,
  attachSelectionBoundsOverlay,
  seedUnplacedNodes,
  stopLayoutOnGrab,
  useGraphCarryOver,
  useGraphLayout,
} from "../network-graph/use-graph-layout";
import { useT } from "../../i18n";
import type { MediaIndex, MediaIndexEntry } from "./media-index";
import { isTrashedMedia } from "./media-index";
import type { WikiKind } from "../../lib/document-types";
import {
  knowledgeKindColor,
  knowledgeKindBorder,
  KNOWLEDGE_KIND_LEGEND_ORDER,
} from "../network-graph/knowledge-colors";
import { isThumbnailable, resolveMediaThumbUrl } from "./media-thumbnails";
import { ownGet } from "../../lib/own-table";

ensureCytoscapePlugins();

// ── グラフカラー（design.md 準拠） ──

const MEDIA_CENTER_COLOR = "#c08b3e";
const MEDIA_CENTER_BORDER = "#a6782f";
const MEDIA_RELATED_COLOR = "#d6b27f";
const MEDIA_RELATED_BORDER = "#a6782f";
const NOTE_NODE_COLOR = "#5b8fb9";
const NOTE_BORDER = "#4a7da6";

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function getMediaShape(type: MediaIndexEntry["type"]): string {
  if (type === "url") return "round-rectangle";
  if (type === "pdf") return "round-triangle";
  return "diamond";
}

export type KnowledgeKindLookup = (rawWikiId: string) => WikiKind | undefined;

function buildMediaGraph(
  entry: MediaIndexEntry,
  mediaIndex: MediaIndex | null,
  getKnowledgeKind: KnowledgeKindLookup | undefined,
  assetThumbUrls: Map<string, string>,
): cytoscape.ElementDefinition[] {
  const elements: cytoscape.ElementDefinition[] = [];
  const centerId = `media-${entry.fileId}`;

  // 中心ノード
  const centerThumb = isThumbnailable(entry) ? assetThumbUrls.get(entry.fileId) : undefined;
  const centerHasThumb = !!centerThumb;
  elements.push({
    data: {
      id: centerId,
      label: truncate(entry.name, 20),
      fullLabel: entry.name,
      color: MEDIA_CENTER_COLOR,
      borderColor: MEDIA_CENTER_BORDER,
      shape: centerHasThumb ? "round-rectangle" : getMediaShape(entry.type),
      size: centerHasThumb ? 60 : 44,
      ...(centerHasThumb ? { thumbUrl: centerThumb } : {}),
    },
    classes: centerHasThumb ? "center-node thumb" : "center-node",
  });

  // 関連アセット
  const allMedia = (mediaIndex?.media ?? []).filter((m) => !isTrashedMedia(m));
  const byFileId = new Map(allMedia.map((m) => [m.fileId, m]));
  const parents: MediaIndexEntry[] = [];
  for (const parentId of entry.derivedFromAssets ?? []) {
    const parent = byFileId.get(parentId);
    if (parent && parent.fileId !== entry.fileId) parents.push(parent);
  }
  const children: MediaIndexEntry[] = [];
  for (const m of allMedia) {
    if (m.fileId === entry.fileId) continue;
    if (m.derivedFromAssets?.includes(entry.fileId)) children.push(m);
  }

  for (const asset of [...parents, ...children]) {
    const assetNodeId = `media-${asset.fileId}`;
    const thumbUrl = isThumbnailable(asset) ? assetThumbUrls.get(asset.fileId) : undefined;
    const hasThumb = !!thumbUrl;
    elements.push({
      data: {
        id: assetNodeId,
        label: truncate(asset.name, 18),
        fullLabel: asset.name,
        color: MEDIA_RELATED_COLOR,
        borderColor: MEDIA_RELATED_BORDER,
        shape: hasThumb ? "round-rectangle" : getMediaShape(asset.type),
        size: hasThumb ? 44 : 30,
        ...(hasThumb ? { thumbUrl } : {}),
      },
      classes: hasThumb ? "clickable asset-node thumb" : "clickable asset-node",
    });
  }
  for (const parent of parents) {
    elements.push({
      data: {
        id: `edge-derived-${parent.fileId}-${entry.fileId}`,
        source: `media-${parent.fileId}`,
        target: centerId,
      },
      classes: "derived",
    });
  }
  for (const child of children) {
    elements.push({
      data: {
        id: `edge-derived-${entry.fileId}-${child.fileId}`,
        source: centerId,
        target: `media-${child.fileId}`,
      },
      classes: "derived",
    });
  }

  // 使用ノート
  const seenNotes = new Set<string>();
  const hiddenKinds: ReadonlySet<string> = hiddenKnowledgeKinds();
  for (const usage of entry.usedIn) {
    if (seenNotes.has(usage.noteId)) continue;
    seenNotes.add(usage.noteId);

    const isKnowledge = usage.noteId.startsWith("wiki:");
    const rawId = isKnowledge ? usage.noteId.slice(5) : usage.noteId;
    const kind = isKnowledge ? getKnowledgeKind?.(rawId) : undefined;
    // 使わない設定の種別（知見・洞察）は点にしない
    if (kind && hiddenKinds.has(kind)) continue;
    const color = isKnowledge ? knowledgeKindColor(kind) : NOTE_NODE_COLOR;
    const borderColor = isKnowledge ? knowledgeKindBorder(kind) : NOTE_BORDER;
    const shape = isKnowledge ? "diamond" : "ellipse";

    elements.push({
      data: {
        id: usage.noteId,
        label: truncate(usage.noteTitle, 18),
        fullLabel: usage.noteTitle,
        color,
        borderColor,
        shape,
        size: 32,
      },
      classes: "clickable note-node",
    });

    elements.push({
      data: {
        id: `edge-${entry.fileId}-${usage.noteId}`,
        source: centerId,
        target: usage.noteId,
      },
    });
  }

  return elements;
}

/**
 * 素材グラフが描画可能か判定する（呼び出し側で UI 表示制御に使う）。
 * 中心メディアしかない場合（孤立アセット）は false を返す。
 */
export function shouldShowAssetGraph(
  entry: MediaIndexEntry,
  mediaIndex: MediaIndex | null | undefined,
): boolean {
  // SidePeek が保持する entry は state スナップショットで、翻訳/PROV 化で usedIn が
  // 増えても古いままになる。最新の mediaIndex から引き直して判定する。
  const resolved = mediaIndex?.media.find((m) => m.fileId === entry.fileId) ?? entry;
  const hasUsages = resolved.usedIn.length > 0;
  const hasRelatedAssets =
    (resolved.derivedFromAssets && resolved.derivedFromAssets.length > 0) ||
    (mediaIndex?.media ?? []).some(
      (m) => m.fileId !== entry.fileId && m.derivedFromAssets?.includes(entry.fileId),
    );
  return hasUsages || hasRelatedAssets;
}

export type AssetGraphPanelProps = {
  entry: MediaIndexEntry;
  mediaIndex?: MediaIndex | null;
  getKnowledgeKind?: KnowledgeKindLookup;
  /** ノートノードクリック時（アセット画面を離れて全画面で開く） */
  onNavigateNote: (noteId: string) => void;
  /** 指定時はノートノードクリックで「離脱せず右に SidePeek で開く」挙動に切り替える */
  onOpenNoteSidePeek?: (noteId: string) => void;
  /** 関連アセットノードクリック時（中心を切り替え） */
  onSwitchAsset?: (entry: MediaIndexEntry) => void;
  /** 凡例を表示するか（コンパクト表示時は省略可） */
  showLegend?: boolean;
  /** 拡大表示（Maximize2）ボタンを出すか。既定 true。
   *  ノートの NetworkGraphView と同じ pattern で portal modal で全画面表示する。 */
  enableExpand?: boolean;
};

export function AssetGraphPanel({
  entry: entryProp,
  mediaIndex,
  getKnowledgeKind,
  onNavigateNote,
  onOpenNoteSidePeek,
  onSwitchAsset,
  showLegend = true,
  enableExpand = true,
}: AssetGraphPanelProps) {
  const t = useT();
  // 開いたまま翻訳/PROV 化で usedIn が増えた場合に追従できるよう、最新の mediaIndex から
  // entry を引き直す（prop の entry は SidePeek の state スナップショットで古くなりうる）。
  const entry = mediaIndex?.media.find((m) => m.fileId === entryProp.fileId) ?? entryProp;
  const graphContainerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const [expanded, setExpanded] = useState(false);

  // ── 手動配置の保存（ノート周辺グラフ・手順フロー・全体グラフと同じ仕組み）──
  const {
    ready: layoutReady,
    positions: savedPositions,
    save: saveLayout,
    reset: resetLayout,
    hasSaved: hasSavedLayout,
    resetSeq: layoutResetSeq,
    showSelectionHint,
  } = useGraphLayout(assetGraphScope(entry.fileId));
  // グラフ構築 effect の依存に入れない（案内の出入りで作り直さない）
  const showSelectionHintRef = useRef(showSelectionHint);
  showSelectionHintRef.current = showSelectionHint;
  const savedPositionsRef = useRef(savedPositions);
  savedPositionsRef.current = savedPositions;
  const saveLayoutRef = useRef(saveLayout);
  saveLayoutRef.current = saveLayout;
  // 組み直す直前の座標と視点。次のグラフが引き継ぐ
  const carryOver = useGraphCarryOver(layoutResetSeq);

  // クリック時の処理と素材インデックスはグラフの形に関係しないので、ref 経由で読む。
  // 描画 effect の依存に入れると、呼び出し側の再描画（インライン関数は毎回別物）や
  // 素材インデックスの更新（OCR の書き戻し等）のたびにグラフが作り直される
  const handlersRef = useRef({ onNavigateNote, onOpenNoteSidePeek, onSwitchAsset, mediaIndex });
  handlersRef.current = { onNavigateNote, onOpenNoteSidePeek, onSwitchAsset, mediaIndex };

  // ESC で拡大解除（ノート graph と同じ挙動）
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);

  // サムネイル URL を解決
  const [assetThumbUrls, setAssetThumbUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const allMedia = (mediaIndex?.media ?? []).filter((m) => !isTrashedMedia(m));
    const targets: MediaIndexEntry[] = [];
    if (isThumbnailable(entry)) targets.push(entry);
    for (const m of allMedia) {
      if (m.fileId === entry.fileId) continue;
      if (!isThumbnailable(m)) continue;
      if (
        entry.derivedFromAssets?.includes(m.fileId) ||
        m.derivedFromAssets?.includes(entry.fileId)
      ) {
        targets.push(m);
      }
    }
    if (targets.length === 0) {
      setAssetThumbUrls(new Map());
      return;
    }
    let cancelled = false;
    const next = new Map<string, string>();
    Promise.all(
      targets.map(async (a) => {
        const url = await resolveMediaThumbUrl(a);
        if (url) next.set(a.fileId, url);
      }),
    ).then(() => {
      if (!cancelled) setAssetThumbUrls(next);
    });
    return () => {
      cancelled = true;
    };
  }, [entry, mediaIndex]);

  // 描画し直すかは中身で決める（mediaIndex の参照は更新のたびに変わる）
  const graphElements = useMemo(
    () => buildMediaGraph(entry, mediaIndex ?? null, getKnowledgeKind, assetThumbUrls),
    [entry, mediaIndex, getKnowledgeKind, assetThumbUrls],
  );
  const graphKey = useGraphDataKey(graphElements);
  // グラフの「形」。読み込み中に形が連続で変わる間は組み直しを 1 回にまとめる
  const structureKey = useGraphStructureKey(
    graphElements.filter((el) => !el.data.source).map((el) => String(el.data.id)),
    graphElements
      .filter((el) => el.data.source)
      .map((el) => ({ source: String(el.data.source), target: String(el.data.target) })),
  );
  // ドラッグ中と読み込み中の連続変化は、組み直しを待たせて 1 回にする
  const { renderKey, beginDrag, endDrag } = useGraphRenderKey(graphKey, structureKey);
  const endDragRef = useRef(endDrag);
  endDragRef.current = endDrag;

  // グラフ描画
  useEffect(() => {
    if (!graphContainerRef.current) return;
    // 保存済みの配置を読み終えるまで組まない（読み込み後に並べ直して見えないように）
    if (!layoutReady) return;
    // applySavedPositions が要素を書き換えるので、メモ化した配列は複製してから渡す
    const elements = graphElements.map((el) => ({ ...el }));

    // 前回の座標を常に引き継ぎ、手動保存があればそれを上に重ねる
    const persisted = savedPositionsRef.current;
    const carry = carryOver.take();
    const carried = carry?.positions ?? null;
    const basePositions =
      carried || persisted ? { ...(carried ?? {}), ...(persisted ?? {}) } : null;
    const { unplacedIds, placedCount } = applySavedPositions(elements, basePositions);
    // 手で整えた並び（保存）を持つノードが 1 つでもあれば fcose は流さない
    const persistedCount = persisted
      ? elements.filter((el) => !el.data.source && ownGet(persisted, String(el.data.id))!).length
      : 0;
    const useSavedLayout = persistedCount > 0;
    // ノードが増えていない組み直しも並べ直さない
    const contentOnlyRebuild = !!carry && unplacedIds.length === 0;
    // 自動レイアウトのアニメーション中にユーザーが掴んだら、レイアウト側が引き下がる
    let layoutStoppedByUser = false;
    let detachGrabStop: (() => void) | null = null;
    // 自動レイアウトが走っている最中か（途中で組み直されたら引き継がず、次は最初から並べる）
    let layoutRunning = false;

    // 点の数に合わせて間隔と引ける下限を決める（数百のトピックが出る素材でも重ならないように）
    const layoutParams = assetGraphLayoutParams(elements.filter((el) => !el.data.source).length);

    const cy = cytoscape({
      container: graphContainerRef.current,
      elements,
      style: themedGraphStyle(assetGraphStyle),
      layout: { name: "preset" },
      ...GRAPH_INIT_OPTIONS,
      // 素材まわりはふつう小さなグラフなので、引きすぎないよう下限を上げる（多いときだけ下げる）
      minZoom: layoutParams.minZoom,
      maxZoom: 3,
    });
    followGraphTheme(cy, assetGraphStyle);

    // 拡大しても点と題は画面上でほとんど大きくしない（間が開く）。全体グラフと同じく、
    // ズームが止まって 150ms たってから 1 回だけ合わせる（最中に書き換えると重い）
    // 点が多いグラフだけ、引いたときに題を描かない（小さなグラフの見え方は変えない）
    if (layoutParams.dense) cy.nodes().addClass("dense");
    let zoomTimer: ReturnType<typeof setTimeout> | null = null;
    cy.on("zoom", () => {
      if (zoomTimer) clearTimeout(zoomTimer);
      zoomTimer = setTimeout(() => {
        zoomTimer = null;
        if (!cy.destroyed()) applyZoomStyle(cy, "node, edge");
      }, 150);
    });

    if (useSavedLayout || contentOnlyRebuild) {
      // 並べ直さない。新しく増えたノードだけ外周に仮置きし、視点は直前のまま保つ
      seedUnplacedNodes(cy, unplacedIds);
      const vp = carry?.viewport;
      if (vp && Math.abs(vp.w - cy.width()) < 2 && Math.abs(vp.h - cy.height()) < 2) {
        cy.viewport({ zoom: vp.zoom, pan: vp.pan });
      } else {
        fitAvoidingHint(cy, 20, showSelectionHintRef.current);
      }
    } else {
    // 前回の座標があれば、そこから続きを計算する（配置替えの繰り返しを見せない）
    // 引き継いだ座標を持つノードが 1 つも無い（別の素材・別のノートに切り替えた）ときは
    // 最初から並べる。全ノードが原点に重なったまま続きを並べると一直線に潰れる
    const gentle = !!carried && placedCount > 0;
    if (gentle) seedUnplacedNodes(cy, unplacedIds);
    const layout = cy.layout({
      name: "fcose",
      animate: true,
      animationDuration: gentle ? 400 : 600,
      animationEasing: "ease-out-cubic" as any,
      quality: "default",
      randomize: !gentle,
      nodeRepulsion: layoutParams.nodeRepulsion,
      idealEdgeLength: layoutParams.idealEdgeLength,
      edgeElasticity: 0.45,
      gravity: 0.3,
      gravityRange: 3.0,
      nodeSeparation: layoutParams.nodeSeparation,
      nodeDimensionsIncludeLabels: layoutParams.nodeDimensionsIncludeLabels,
      padding: 30,
    } as any);
    layout.on("layoutstop", () => {
      layoutRunning = false;
      // ドラッグで止めた場合は fit しない（勝手に視点が動くと戻されたように見える）
      if (!layoutStoppedByUser) fitAvoidingHint(cy, 20, showSelectionHintRef.current);
    });
    layoutRunning = true;
    layout.run();
    detachGrabStop = stopLayoutOnGrab(cy, {
      stop: () => {
        layoutStoppedByUser = true;
        layout.stop();
      },
    });
    }

    // ドラッグ終了で現在の並びを保存し、その後で（待たせていた）組み直しを許可する
    const detachPersistence = attachCytoscapeLayoutPersistence(cy, (positions, movedMultiple) => {
      saveLayoutRef.current(positions, movedMultiple);
      endDragRef.current();
    });
    const onDragStart = () => beginDrag();
    cy.on("drag", "node", onDragStart);
    // 複数選択中はグループを囲む矩形を出す（React Flow と同じ見え方）
    const detachSelectionBounds = attachSelectionBoundsOverlay(cy);

    // 乗せた点と、その相手（中心の素材）だけを残して周りを薄くする。ノートのグラフ・
    // 全体グラフと同じ見せ方。点が多いと題が重なるので、乗せた点の題は省かずに出す
    cy.on("mouseover", "node", (evt) => {
      const node = evt.target;
      const neighborhood = node.neighborhood();
      cy.batch(() => {
        cy.elements().addClass("faded");
        node.removeClass("faded").addClass("hover");
        neighborhood.removeClass("faded");
        neighborhood.nodes().addClass("hover-neighbor");
        neighborhood.edges().addClass("hover-connected");
      });
      if (node.hasClass("clickable") && graphContainerRef.current) {
        graphContainerRef.current.style.cursor = "pointer";
      }
    });
    cy.on("mouseout", "node", () => {
      cy.batch(() => {
        cy.elements().removeClass("faded hover hover-neighbor hover-connected");
      });
      if (graphContainerRef.current) graphContainerRef.current.style.cursor = "default";
    });

    cy.on("tap", "node.note-node", (evt) => {
      const h = handlersRef.current;
      (h.onOpenNoteSidePeek ?? h.onNavigateNote)(evt.target.id());
    });
    cy.on("tap", "node.asset-node", (evt) => {
      const h = handlersRef.current;
      const nodeId = evt.target.id();
      const fileId = nodeId.replace(/^media-/, "");
      const next = h.mediaIndex?.media.find((m) => m.fileId === fileId);
      if (next) h.onSwitchAsset?.(next);
    });

    cyRef.current = cy;

    return () => {
      if (zoomTimer) clearTimeout(zoomTimer);
      cy.off("drag", "node", onDragStart);
      detachSelectionBounds();
      detachGrabStop?.();
      detachPersistence();
      // 次のグラフ（この cleanup の直後に組まれる）へ座標と視点を渡してから破棄する
      carryOver.keep(cy, !layoutRunning || layoutStoppedByUser);
      cy.destroy();
      cyRef.current = null;
    };
    // savedPositions / saveLayout / クリック時の処理 / 素材インデックスは ref 経由で読む
    // （依存に入れると、ドラッグ → 保存 → 再構築のループや、呼び出し側の再描画のたびの
    // 作り直しになる）。getKnowledgeKind の変化は graphElements → renderKey に表れる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    renderKey,
    expanded,
    layoutReady,
    layoutResetSeq,
    beginDrag,
  ]);

  // 凡例 + 拡大トグル（拡大時 / 通常時で共通）
  const legendBar = (showLegend || enableExpand) ? (
    <div className="px-4 py-2 border-b border-border flex items-center flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground shrink-0">
      {showLegend && (
        <>
          <span className="flex items-center gap-1">
            <span
              className="inline-block w-2.5 h-2.5 rounded-sm"
              style={{ backgroundColor: MEDIA_CENTER_COLOR, transform: "rotate(45deg)" }}
            />
            {t("asset.legendMedia")}
          </span>
          <span className="flex items-center gap-1">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: NOTE_NODE_COLOR }}
            />
            {t("asset.legendNote")}
          </span>
          {KNOWLEDGE_KIND_LEGEND_ORDER.map((kind) => (
            <span key={kind} className="flex items-center gap-1">
              <span
                className="inline-block w-2.5 h-2.5"
                style={{
                  backgroundColor: knowledgeKindColor(kind),
                  transform: "rotate(45deg)",
                }}
              />
              {t(`knowledge.kind.${kind}` as any)}
            </span>
          ))}
        </>
      )}
      <span className="ml-auto flex items-center gap-2">
        {showLegend && (
          <span className="text-[10px] text-muted-foreground/60">
            {t("asset.clickToNavigate")}
          </span>
        )}
        {/* 手で整えた並びがあるときだけ、自動配置に戻す入口を出す */}
        {hasSavedLayout && (
          <button
            onClick={() => {
              // 引き継ぎは次の構築で捨てられる（useGraphCarryOver が resetSeq の変化を見る）
              resetLayout();
            }}
            className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            data-tooltip={t("graph.layout.resetHint")}
            aria-label={t("graph.layout.reset")}
          >
            <RotateCcw size={12} />
          </button>
        )}
        {enableExpand && (
          <button
            onClick={() => setExpanded((v) => !v)}
            className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            data-tooltip={expanded ? t("asset.graph.close") + " (Esc)" : t("asset.graph.expand")}
            aria-label={expanded ? t("asset.graph.close") : t("asset.graph.expand")}
          >
            {expanded ? <X size={12} /> : <Maximize2 size={12} />}
          </button>
        )}
      </span>
    </div>
  ) : null;

  // 拡大時は portal で画面全体に重ねる（ノート NetworkGraphView と同じ pattern）
  if (expanded) {
    return createPortal(
      <div
        className="fixed inset-0 z-[120] flex items-center justify-center p-6"
        data-esc-layer
        style={{ background: "rgba(0, 0, 0, 0.45)" }}
        onClick={() => setExpanded(false)}
      >
        <div
          className="relative flex flex-col rounded-lg shadow-2xl overflow-hidden"
          style={{ background: "var(--color-background)", width: "min(1400px, 95vw)", height: "92vh" }}
          onClick={(e) => e.stopPropagation()}
        >
          {legendBar}
          <div className="flex-1 relative">
            <div ref={graphContainerRef} className="w-full h-full" />
            <GraphSelectionHint show={showSelectionHint} />
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div className="flex flex-col h-full">
      {legendBar}
      <div className="flex-1 relative" style={{ background: "var(--color-background)" }}>
        <div ref={graphContainerRef} className="w-full h-full" />
        <GraphSelectionHint show={showSelectionHint} />
      </div>
    </div>
  );
}
