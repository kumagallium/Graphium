// ノート間ネットワークグラフ（Obsidian 風）
// Cytoscape.js + fcose で派生関係をヌルヌル可視化
// design.md テーマカラー準拠

import { followGraphTheme, themedGraphStyle } from "./graph-dark";
import { useEffect, useRef, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, RotateCcw, SmilePlus, X } from "lucide-react";
import cytoscape from "cytoscape";
import { ensureCytoscapePlugins } from "../../lib/cytoscape-setup";
import { limitGraphHops, type NoteGraphData } from "./graph-builder";
import type { WikiKind } from "../../lib/document-types";
import {
  knowledgeKindColor,
  knowledgeKindBorder,
  KNOWLEDGE_KIND_LEGEND_ORDER,
} from "./knowledge-colors";
import { useT } from "../../i18n";
import { resolveMediaThumbUrl } from "../asset-browser/media-thumbnails";
import { activityTypeLabelKey } from "../document-provenance/activity-label";
import { openExternalUrl } from "../../lib/external-link";
import { noteGraphScope } from "./graph-layout";
import { useGraphDataKey, useGraphRenderKey, useGraphStructureKey } from "./graph-identity";
import { GraphSelectionHint } from "./GraphSelectionHint";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { fitAvoidingHint } from "./fit-with-clearance";
import {
  GRAPH_ACCENT_COLOR,
  GRAPH_INIT_OPTIONS,
  GRAPH_PROPOSAL_NODE_BORDER,
  GRAPH_PROPOSAL_NODE_COLOR,
  GRAPH_SHARED_NODE_BORDER,
  GRAPH_SHARED_NODE_COLOR,
  baseEdgeStyle,
  baseNodeStyle,
  hoverFullLabelStyle,
  interactionStyles,
  nodeIconStyles,
  reactionMarkStyles,
} from "./graph-theme";
import { applyReactionMarks, graphHasReactions, reactionTargetForGraphNode } from "./graph-reactions";
import { GraphNodeCard } from "./graph-node-card";
import { placeNodeCard } from "./graph-node-card-position";
import { ReactionLegendItems } from "./reaction-legend";
import { useReactions } from "../reactions/reaction-store";
import {
  graphNodeIconDataUri,
  graphNodeIconKind,
  graphNodeIconNeedsLightFill,
  graphNodeIconStroke,
} from "./graph-node-icon";
import {
  applySavedPositions,
  attachCytoscapeLayoutPersistence,
  attachSelectionBoundsOverlay,
  seedUnplacedNodes,
  stopLayoutOnGrab,
  useGraphCarryOver,
  useGraphLayout,
} from "./use-graph-layout";
import { ownGet } from "../../lib/own-table";

// fcose レイアウト登録（重複防止）
ensureCytoscapePlugins();

// ── design.md テーマカラー準拠 ──

const NODE_COLORS = {
  current: "#4B7A52", // ブランドグリーン（現在のノート）
  hop1: "#5b8fb9",    // 落ち着いた青（1ホップ）
  hop2: "#b8c9be",    // 淡いグリーングレー（2ホップ）
  wiki: "#9b6dcc",    // パープル（Wiki ドキュメント）
  external: "#9aa0a6", // グレー（PDF / URL 等の外部ソース）
} as const;

const EDGE_COLOR = "#b8d4bb"; // 淡いグリーン

type ExternalKind = "pdf" | "url" | "document" | "conversation" | "chat" | "memo" | "media";
type SharedKind = "shared" | "proposal";

function getNodeColor(
  hop: number,
  isCurrent: boolean,
  isWiki?: boolean,
  external?: ExternalKind,
  wikiKind?: WikiKind,
  sharedKind?: SharedKind,
): string {
  if (isCurrent) return NODE_COLORS.current;
  if (sharedKind === "shared") return GRAPH_SHARED_NODE_COLOR;
  if (sharedKind === "proposal") return GRAPH_PROPOSAL_NODE_COLOR;
  if (external) return NODE_COLORS.external;
  if (isWiki) return knowledgeKindColor(wikiKind);
  if (hop === 1) return NODE_COLORS.hop1;
  return NODE_COLORS.hop2;
}

function getBorderColor(
  hop: number,
  isCurrent: boolean,
  isWiki?: boolean,
  external?: ExternalKind,
  wikiKind?: WikiKind,
  sharedKind?: SharedKind,
): string {
  if (isCurrent) return "#3d6844";
  if (sharedKind === "shared") return GRAPH_SHARED_NODE_BORDER;
  if (sharedKind === "proposal") return GRAPH_PROPOSAL_NODE_BORDER;
  if (external) return "#6e7378";
  if (isWiki) return knowledgeKindBorder(wikiKind);
  if (hop === 1) return "#4a7da6";
  return "#9cb5a4";
}

function getNodeSize(isCurrent: boolean): number {
  return isCurrent ? 40 : 28;
}

function getNodeShape(isCurrent: boolean, isWiki?: boolean, external?: ExternalKind): string {
  if (isCurrent) return "ellipse";
  if (external) return "rectangle";
  return isWiki ? "diamond" : "ellipse";
}

/** 最大化したときもカードを出さない（今までどおり開く）ノードの接頭辞 */
const CARDLESS_PREFIXES = ["pdf:", "document:", "conversation:", "url:", "media:", "shared:", "proposal:", "memos:", "chat:"];

/** ノードのそばに出すカードの大きさの見積もり（位置計算用。題が 2 行のとき） */
const CARD_WIDTH = 240;
const CARD_HEIGHT = 112;

// ── Cytoscape スタイル ──

const cytoscapeStyle: cytoscape.StylesheetStyle[] = [
  {
    selector: "node",
    style: {
      ...baseNodeStyle,
      "background-color": "data(color)",
      shape: "data(shape)" as any,
      width: "data(size)",
      height: "data(size)",
      "border-color": "data(borderColor)",
      // shared / proposal ノードだけ破線縁（既定は solid）。手元のノートと
      // 見分けが付くようにする（design.md「共通スタイルの正は graph-theme.ts」）。
      "border-style": "data(borderStyle)" as any,
    },
  },
  ...reactionMarkStyles,
  ...interactionStyles,
  hoverFullLabelStyle,
  {
    selector: "edge",
    style: {
      ...baseEdgeStyle,
      "line-color": EDGE_COLOR,
      "target-arrow-color": EDGE_COLOR,
      // shared / proposal との辺だけ破線（既定は solid）
      "line-style": "data(lineStyle)" as any,
    },
  },
  // 控えめな線（付けたメモなど）: 実線のまま細く薄く
  {
    selector: "edge.weak",
    style: { width: 0.75, opacity: 0.5 },
  },
  // 参照（本文の @ でつないだだけのノート・Knowledge の参照）: 向きが無いので矢印を付けず
  // 破線にする（全体グラフの「参照」と同じ見分け方。lib/note-link-kind.ts）
  {
    selector: "edge.undirected",
    style: { "line-style": "dashed", "target-arrow-shape": "none" },
  },
  // ホバーノードに接続するエッジ
  {
    selector: "edge.hover-connected",
    style: {
      width: 2.5,
      "line-color": GRAPH_ACCENT_COLOR,
      "target-arrow-color": GRAPH_ACCENT_COLOR,
      "z-index": 10,
    },
  },
  ...nodeIconStyles,
  // 画像 / 動画メディアノード: サムネイルを背景画像として表示
  // contain で全体を見せる（縦横比は維持、余白は塗り色）。
  {
    selector: "node.thumb",
    style: {
      "background-image": "data(thumbUrl)" as any,
      "background-fit": "contain" as any,
      "background-opacity": 1 as any,
      "background-color": "#ffffff",
      "background-clip": "node" as any,
      shape: "round-rectangle",
      width: 40,
      height: 40,
    },
  },
];

/** 2 つの Map が同じキーと値を持つか */
function sameStringMap(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

// ── コンポーネント ──

/** 近傍グラフの表示ホップ数は端末ごとに覚える（読み書きできなければ既定の 1） */
const MAX_HOP_KEY = "graphium.neighborhood.maxHop";
function readMaxHop(): 1 | 2 {
  try {
    return localStorage.getItem(MAX_HOP_KEY) === "2" ? 2 : 1;
  } catch {
    return 1;
  }
}
function writeMaxHop(hop: 1 | 2) {
  try {
    localStorage.setItem(MAX_HOP_KEY, String(hop));
  } catch {
    // 保存できなくても表示は切り替わる
  }
}

export function NetworkGraphPanel({
  data: fullData,
  onNavigate,
  onOpenMedia,
  onOpenUrl,
  onOpenMemo,
  onOpenMemoGroup,
  onOpenSharedEntry,
}: {
  data: NoteGraphData;
  onNavigate: (noteId: string) => void;
  onOpenMedia?: (fileId: string) => void;
  /** URL ソースノードをアプリ内（素材サイドピークのリーダー）で開く。未指定なら外部ブラウザ。 */
  onOpenUrl?: (url: string) => void;
  /** memo: ソースノードをメモギャラリーの該当詳細で開く。未指定なら表示のみ。 */
  onOpenMemo?: (captureId: string) => void;
  /** 「メモ n 件」のまとめノード（memos:<相手のノード ID>）をクリックしたとき。渡す id は相手のノード ID。 */
  onOpenMemoGroup?: (targetNodeId: string) => void;
  /**
   * shared / proposal ノード（sharedKind 付き）をクリックしたときに呼ばれる。
   * 渡す id は node.id から prefix（"shared:" / "proposal:"）を除いた
   * SharedEntry.id。未指定ならクリックしても何もせず、カーソルも変えない
   * （このノート周辺グラフだけの仮想ノードで、開き先は呼び出し側にしかない）。
   */
  onOpenSharedEntry?: (sharedId: string) => void;
}) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  // 表示するホップ数（既定 1）。データは 2 ホップ分を持ち、表示側で絞る。
  // 絞ってもノードの座標保存はノード id 単位なので、切り替えても並びは保たれる
  const [maxHop, setMaxHop] = useState<1 | 2>(readMaxHop);
  const data = useMemo(() => limitGraphHops(fullData, maxHop), [fullData, maxHop]);
  const hasHop2 = fullData.nodes.some((n) => n.hop >= 2);

  // グラフの中身が同じ限り作り直さない。data は元ファイルが読み込まれるたびに
  // 新しいオブジェクトになるので、参照を依存にするとノートを保存するたびに
  // グラフが組み直され、自動レイアウトが走ってノードが飛ぶ
  const dataKey = useGraphDataKey(data);
  // グラフの「形」（ノード id とエッジの端点）。読み込み中に形が連続で変わる間は
  // useGraphRenderKey が組み直しを 1 回にまとめる
  const structureKey = useGraphStructureKey(
    data.nodes.map((n) => n.id),
    data.edges,
  );
  // ドラッグ中と読み込み中の連続変化は、組み直しを待たせて 1 回にする
  const { renderKey, beginDrag, endDrag } = useGraphRenderKey(dataKey, structureKey);
  const endDragRef = useRef(endDrag);
  endDragRef.current = endDrag;

  // 画像 / 動画メディアノードのサムネイル静止画 URL を非同期解決して保持する。
  // プロバイダ依存の URL（media-server:// 等）は Cytoscape の background-image で
  // 直接読めない（動画はそもそも image MIME ではない）ため、resolveMediaThumbUrl を経由する。
  const [mediaThumbs, setMediaThumbs] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const thumbableNodes = data.nodes.filter(
      (n) =>
        n.external === "media" &&
        (n.mediaType === "image" || n.mediaType === "video") &&
        n.mediaFileId,
    );
    // 中身が同じなら前の Map を返して参照を保つ。mediaThumbs は描画 effect の依存なので、
    // 新しい Map を作るだけでグラフが組み直される。しかも renderKey の待ち（debounce）を
    // すり抜けて即座に組むため、ナレッジ生成中のように周辺が数秒おきに変わると、
    // 自動レイアウトのアニメーション中に再度組み直され、座標を引き継げず最初から並べ直す
    if (thumbableNodes.length === 0) {
      setMediaThumbs((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    let cancelled = false;
    const next = new Map<string, string>();
    Promise.all(
      thumbableNodes.map(async (n) => {
        const url = await resolveMediaThumbUrl({
          type: n.mediaType,
          url: n.externalUrl ?? "",
          fileId: n.mediaFileId!,
        });
        if (url) next.set(n.mediaFileId!, url);
      }),
    ).then(() => {
      if (!cancelled) setMediaThumbs((prev) => (sameStringMap(prev, next) ? prev : next));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataKey]);
  const [expanded, setExpanded] = useState(false);

  // ── リアクション ──
  // 印は cy のクラスの付け外しだけ。構築 effect の依存には入れない（入れると付けるたびに
  // 組み直されて並べ直しが走る）ので、ref で読んで、変わったら今の cy に掛け直す
  const reactions = useReactions();
  const [reactionsOnly, setReactionsOnly] = useState(false);
  const reactionsRef = useRef(reactions);
  reactionsRef.current = reactions;
  const reactionsOnlyRef = useRef(reactionsOnly);
  reactionsOnlyRef.current = reactionsOnly;
  const hasReactions = useMemo(() => graphHasReactions(data.nodes, reactions), [data.nodes, reactions]);
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    applyReactionMarks(cy, reactions, { dimOthers: reactionsOnly });
  }, [reactions, reactionsOnly]);

  // 最大化したグラフでノードをタップしたときに出すカード（ナレッジ・メモ・ノートだけ）
  type NodeCard = {
    nodeId: string;
    kind: "wiki" | "memo" | "note";
    wikiKind?: WikiKind;
    title: string;
    /** コンテナ内でのノードの位置 */
    anchor: { x: number; y: number };
    /** コンテナの大きさ */
    box: { width: number; height: number };
  };
  const [card, setCard] = useState<NodeCard | null>(null);
  const cardOpenRef = useRef(false);
  cardOpenRef.current = card !== null;

  // ── 手動配置の保存 ──
  //
  // スコープは中心ノート（isCurrent）。中心を持たないグラフは保存対象外にする。
  const currentNodeId = data.nodes.find((n) => n.isCurrent)?.id ?? null;
  const layoutScope = currentNodeId ? noteGraphScope(currentNodeId) : null;
  const {
    ready: layoutReady,
    positions: savedPositions,
    save: saveLayout,
    reset: resetLayout,
    hasSaved: hasSavedLayout,
    resetSeq: layoutResetSeq,
    showSelectionHint,
  } = useGraphLayout(layoutScope);
  // fit の時点で範囲選択の案内が出ているか。出ている間は下端の帯にノードが被らないよう
  // 下の余白を広げて fit する（構築 effect の依存には入れず、ref で読む）
  const showSelectionHintRef = useRef(showSelectionHint);
  showSelectionHintRef.current = showSelectionHint;
  // 保存のたびに参照が変わるので、グラフ構築 effect の依存には入れず ref で読む
  // （入れるとドラッグ→保存→再構築のループになる）
  const savedPositionsRef = useRef(savedPositions);
  savedPositionsRef.current = savedPositions;
  const saveLayoutRef = useRef(saveLayout);
  saveLayoutRef.current = saveLayout;
  // 組み直す直前の座標と視点。次のグラフが引き継ぐ
  const carryOver = useGraphCarryOver(layoutResetSeq);

  // 開き先の関数も ref で読む。呼び出し側（ノート画面）は毎回新しい関数を渡すので、
  // 依存に入れるとノート画面が描き直されるたびにグラフが組み直される。ナレッジ生成中は
  // 数秒おきに描き直されるため、そのたびに並べ直しが走ってちらついていた
  const handlersRef = useRef({ onNavigate, onOpenMedia, onOpenUrl, onOpenMemo, onOpenMemoGroup, onOpenSharedEntry });
  handlersRef.current = { onNavigate, onOpenMedia, onOpenUrl, onOpenMemo, onOpenMemoGroup, onOpenSharedEntry };

  // Esc キーで拡大解除
  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // カードが出ていればカードだけ閉じる（最大化は閉じない）
      if (cardOpenRef.current) setCard(null);
      else setExpanded(false);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [expanded]);

  useEffect(() => {
    if (!containerRef.current) return;

    // 保存済みの配置を読み終えるまで組まない。先に自動レイアウトで組んでしまうと、
    // 復元のたびにノードが飛んで見える
    if (!layoutReady) return;

    // グラフデータが空なら表示しない
    if (data.nodes.length === 0) {
      if (cyRef.current) {
        cyRef.current.destroy();
        cyRef.current = null;
      }
      return;
    }

    // Cytoscape 要素を構築
    const elements: cytoscape.ElementDefinition[] = [];

    // ラベルが長いとノード周辺で重なるので、表示用に省略する。フルタイトルはツールチップで読める。
    const truncate = (s: string, max = 18): string =>
      [...s].length > max ? `${[...s].slice(0, max).join("")}…` : s;

    for (const node of data.nodes) {
      const color = getNodeColor(
        node.hop,
        node.isCurrent,
        node.isWiki,
        node.external,
        node.wikiKind,
        node.sharedKind,
      );
      // 種類は絵文字でなく lucide のアイコン（背景画像）で見分ける。ラベルはタイトルのみ。
      const baseTitle = node.title;
      // wiki ノードの成長サマリ（hover 時のフルラベルにのみ出す。通常表示は不変）
      const growthLine = node.growth
        ? (() => {
            const key = activityTypeLabelKey(node.growth.lastOp);
            const op = key ? t(key as never) : node.growth.lastOp;
            return `\n↗ ${t("graph.growthSummary", { count: String(node.growth.count), op })}`;
          })()
        : "";
      // 画像 / 動画メディアでサムネイルが解決済みなら背景画像表示にする
      const thumbUrl =
        node.external === "media" &&
        (node.mediaType === "image" || node.mediaType === "video") &&
        node.mediaFileId
          ? mediaThumbs.get(node.mediaFileId)
          : undefined;
      const hasThumb = !!thumbUrl;
      const borderColor = getBorderColor(
        node.hop,
        node.isCurrent,
        node.isWiki,
        node.external,
        node.wikiKind,
        node.sharedKind,
      );
      const iconKind = hasThumb ? undefined : graphNodeIconKind(node);
      elements.push({
        data: {
          id: node.id,
          label: truncate(baseTitle, 18),
          fullLabel: baseTitle + growthLine,
          // カード（最大化したとき）に出す素の題と、ナレッジの種類
          title: baseTitle,
          wikiKind: node.wikiKind,
          color,
          borderColor,
          // shared / proposal ノードだけ破線縁。手元のノートと見分けが付くように
          // する（design.md「共通スタイルの正は graph-theme.ts」）。
          borderStyle: node.sharedKind ? "dashed" : "solid",
          size: getNodeSize(node.isCurrent),
          shape: hasThumb ? "round-rectangle" : getNodeShape(node.isCurrent, node.isWiki, node.external),
          hop: node.hop,
          isCurrent: node.isCurrent,
          isWiki: !!node.isWiki,
          sharedKind: node.sharedKind,
          externalUrl: node.externalUrl,
          ...(hasThumb ? { thumbUrl } : {}),
          ...(iconKind
            ? { iconUrl: graphNodeIconDataUri(iconKind, graphNodeIconStroke(iconKind, borderColor)) }
            : {}),
        },
        ...(hasThumb
          ? { classes: "thumb" }
          : iconKind
          ? { classes: graphNodeIconNeedsLightFill(iconKind) ? "icon icon-light" : "icon" }
          : {}),
      });
    }

    for (const edge of data.edges) {
      elements.push({
        data: {
          id: `${edge.source}->${edge.target}`,
          source: edge.source,
          target: edge.target,
          label: edge.sourceBlockLabel ?? "",
          // shared / proposal との辺だけ破線（既定は実線）
          lineStyle: edge.dashed ? "dashed" : "solid",
        },
        ...(edge.weak || edge.relation === "reference"
          ? { classes: [edge.weak ? "weak" : "", edge.relation === "reference" ? "undirected" : ""].filter(Boolean).join(" ") }
          : {}),
      });
    }

    // 前回の座標を常に引き継ぎ、手動保存があればそれを上に重ねる。
    // 「並べ直すか」はこの後の分岐で決める — 引き継ぎと並べ直しは別の話
    const persisted = savedPositionsRef.current;
    const carry = carryOver.take();
    const carried = carry?.positions ?? null;
    const basePositions =
      carried || persisted ? { ...(carried ?? {}), ...(persisted ?? {}) } : null;
    const { unplacedIds, placedCount } = applySavedPositions(elements, basePositions);
    // 手で整えた並び（保存）を持つノードが 1 つでもあれば自動レイアウトは流さない
    const persistedCount = persisted ? data.nodes.filter((n) => ownGet(persisted, n.id)!).length : 0;
    const useSavedLayout = persistedCount > 0;
    // ノードが増えていない組み直し（中身の変化・削除だけ）も並べ直す理由が無い
    const contentOnlyRebuild = !!carry && unplacedIds.length === 0;
    // 自動レイアウトのアニメーション中にユーザーが掴んだら、レイアウト側が引き下がる
    let layoutStoppedByUser = false;
    let detachGrabStop: (() => void) | null = null;
    // 自動レイアウトが走っている最中か（途中で組み直されたら引き継がず、次は最初から並べる）
    let layoutRunning = false;

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: themedGraphStyle(cytoscapeStyle),
      layout: { name: "preset" },
      // ラベル衝突を抑えるため、ホバー時にフルラベルを表示する設定
      // （ノード自体の label は data.label = 省略形）
      ...GRAPH_INIT_OPTIONS,
    });
    followGraphTheme(cy, cytoscapeStyle);

    // fcose レイアウト実行（要素描画後にアニメーション開始）
    // ラベル重なり対策 + ホップ距離の可視化:
    //   - ノード反発と理想エッジ長を大きめにとって全体間隔を確保
    //   - idealEdgeLength を hop 差に応じて変える（中心→hop1 は短い、hop2 へは長い）
    //     ことで「ホップ数が近いほど中心に近い」配置になる。
    //   - hop 数が多いノード自体に少し負の gravity をかけて外側へ押し出す
    if (useSavedLayout || contentOnlyRebuild) {
      // 並べ直さない: 保存済みの並びの復元、または中身だけの組み直し。
      // 新しく増えたノードだけ外周に仮置きし、視点は直前のまま保つ
      // （fit し直すと、ノートを保存するたびに視点が飛ぶ）
      seedUnplacedNodes(cy, unplacedIds);
      const vp = carry?.viewport;
      // コンテナの大きさが変わっていたら（パネル ⇄ 全画面）視点は引き継げない
      if (vp && Math.abs(vp.w - cy.width()) < 2 && Math.abs(vp.h - cy.height()) < 2) {
        cy.viewport({ zoom: vp.zoom, pan: vp.pan });
      } else {
        fitAvoidingHint(cy, 20, showSelectionHintRef.current);
      }
    } else {
    // 前回の座標があれば、そこから続きを計算する（randomize しない）。
    // 読み込み中にノードが増えるたび全体を並べ直すと、配置替えが何度も
    // 走って見える。続きから動かせば「育っていく」見え方になる
    // 引き継いだ座標を持つノードが 1 つも無い（別の素材・別のノートに切り替えた）ときは
    // 最初から並べる。全ノードが原点に重なったまま続きを並べると一直線に潰れる
    const gentle = !!carried && placedCount > 0;
    if (gentle) seedUnplacedNodes(cy, unplacedIds);
    const layout = cy.layout({
      name: "fcose",
      animate: true,
      animationDuration: gentle ? 400 : 800,
      animationEasing: "ease-out-cubic" as any,
      quality: "default",
      randomize: !gentle,
      nodeRepulsion: (node: any) => {
        // hop が大きいほど周辺ノードと反発を弱め、現在ノード周辺を密にする
        const hop = node.data("hop") ?? 0;
        return 12000 + hop * 4000;
      },
      idealEdgeLength: (edge: any) => {
        // エッジが繋ぐノードの hop 差で理想の長さを変える
        const a = edge.source().data("hop") ?? 0;
        const b = edge.target().data("hop") ?? 0;
        const maxHop = Math.max(a, b);
        // 中心(0)とのエッジは短く、hop が深くなるほど長く
        if (maxHop <= 1) return 120;
        if (maxHop <= 2) return 220;
        return 300;
      },
      edgeElasticity: 0.35,
      gravity: 0.4,
      gravityRange: 4.0,
      nodeSeparation: 140,
      padding: 60,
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

    // ── ホバーエフェクト ──

    cy.on("mouseover", "node", (evt) => {
      const node = evt.target;
      const neighborhood = node.neighborhood();

      // 全要素をフェード
      cy.elements().addClass("faded");

      // ホバーノード + 隣接をハイライト
      node.removeClass("faded").addClass("hover");
      neighborhood.removeClass("faded");
      neighborhood.nodes().addClass("hover-neighbor");
      neighborhood.edges().addClass("hover-connected");

      // カーソル変更（他ノートならポインター）。
      // shared / proposal ノードは onOpenSharedEntry が無ければクリックしても
      // 何も起きないので、カーソルも変えない（未配線の文脈で押せそうに見せない）。
      const isCurrent = node.data("isCurrent");
      const sharedKind = node.data("sharedKind") as "shared" | "proposal" | undefined;
      if (!isCurrent && !(sharedKind && !handlersRef.current.onOpenSharedEntry)) {
        containerRef.current!.style.cursor = "pointer";
      }
    });

    cy.on("mouseout", "node", () => {
      cy.elements().removeClass("faded hover hover-neighbor hover-connected");
      containerRef.current!.style.cursor = "default";
    });

    // ノードクリックでナビゲーション
    cy.on("tap", "node", (evt) => {
      const nodeId: string = evt.target.id();
      const isCurrent = evt.target.data("isCurrent");
      if (isCurrent) return;
      // 最大化したグラフでは、ナレッジ・メモ・ふつうのノートはすぐ開かず、そばにカードを出す
      // （そこでリアクションを付けられる）。ほかのノードは今までの動き
      if (expanded) {
        const nodeIsWiki = !!evt.target.data("isWiki");
        const kind = nodeIsWiki
          ? "wiki"
          : nodeId.startsWith("memo:")
          ? "memo"
          : CARDLESS_PREFIXES.some((p) => nodeId.startsWith(p))
          ? null
          : "note";
        if (kind) {
          const pos = evt.target.renderedPosition();
          setCard({
            nodeId,
            kind,
            wikiKind: evt.target.data("wikiKind"),
            title: evt.target.data("title") ?? nodeId,
            anchor: { x: pos.x, y: pos.y },
            box: { width: cy.width(), height: cy.height() },
          });
          return;
        }
      }
      const { onNavigate, onOpenMedia, onOpenUrl, onOpenMemo, onOpenMemoGroup, onOpenSharedEntry } = handlersRef.current;
      // 外部ソース: PDF はストレージプロバイダの blob URL、URL は元 URL
      const externalUrl: string | undefined = evt.target.data("externalUrl");
      if (nodeId.startsWith("pdf:")) {
        if (onOpenMedia) onOpenMedia(nodeId.slice(4));
        return;
      }
      if (nodeId.startsWith("document:")) {
        // Word(.docx) など document 素材を PDF と同じくアセットモーダルで開く
        if (onOpenMedia) onOpenMedia(nodeId.slice("document:".length));
        return;
      }
      if (nodeId.startsWith("conversation:")) {
        // AI との会話の素材も document と同じくアセットモーダルで開く
        if (onOpenMedia) onOpenMedia(nodeId.slice("conversation:".length));
        return;
      }
      if (nodeId.startsWith("chat:")) {
        // AI チャット由来ソースは開けるアセットが無いので何もしない
        return;
      }
      if (nodeId.startsWith("shared:")) {
        // 派生元の共有エントリ。未配線なら何もしない（カーソルも変えていない）
        onOpenSharedEntry?.(nodeId.slice("shared:".length));
        return;
      }
      if (nodeId.startsWith("proposal:")) {
        // このノートへの提案。未配線なら何もしない（カーソルも変えていない）
        onOpenSharedEntry?.(nodeId.slice("proposal:".length));
        return;
      }
      if (nodeId.startsWith("memos:")) {
        // 「メモ n 件」のまとめ。相手（ノート／素材）側で開く先を決める（未配線なら表示のみ）
        onOpenMemoGroup?.(nodeId.slice("memos:".length));
        return;
      }
      if (nodeId.startsWith("memo:")) {
        // メモ由来ソースはメモギャラリーの該当詳細を開く（未配線なら表示のみ）
        onOpenMemo?.(nodeId.slice("memo:".length));
        return;
      }
      if (nodeId.startsWith("url:")) {
        if (externalUrl) {
          // アプリ内リーダー（素材サイドピーク）を優先。未配線の文脈のみ外部ブラウザ。
          if (onOpenUrl) onOpenUrl(externalUrl);
          else void openExternalUrl(externalUrl);
        }
        return;
      }
      // 画像/動画/音声メディア: PDF と同じく onOpenMedia 経由でアセットモーダルを開く
      if (nodeId.startsWith("media:")) {
        if (onOpenMedia) onOpenMedia(nodeId.slice(6));
        return;
      }
      // wiki ノードは "wiki:" プレフィックスを付けて遷移
      const isWiki = !!evt.target.data("isWiki");
      onNavigate(isWiki ? `wiki:${nodeId}` : nodeId);
    });

    // カードを閉じる操作: 背景のタップ・パン・ズーム・ノードのドラッグ
    const closeCard = () => setCard(null);
    cy.on("tap", (evt) => {
      if (evt.target === cy) closeCard();
    });
    cy.on("pan zoom", closeCard);
    cy.on("drag", "node", closeCard);

    // リアクションの印も、作ったその場で掛ける（組み直しで消えないように）
    applyReactionMarks(cy, reactionsRef.current, { dimOthers: reactionsOnlyRef.current });

    cyRef.current = cy;

    return () => {
      // 組み直し・最大化の切り替え・破棄でカードは閉じる
      setCard(null);
      cy.off("drag", "node", onDragStart);
      detachSelectionBounds();
      detachGrabStop?.();
      detachPersistence();
      // 次のグラフ（この cleanup の直後に組まれる）へ座標と視点を渡してから破棄する
      carryOver.keep(cy, !layoutRunning || layoutStoppedByUser);
      cy.destroy();
      cyRef.current = null;
    };
    // savedPositions / saveLayout は ref 経由で読む（依存に入れると
    // ドラッグ → 保存 → 再構築のループになる）
  }, [
    renderKey,
    expanded,
    mediaThumbs,
    layoutReady,
    layoutResetSeq,
    beginDrag,
  ]);

  // ※ Hooks の呼び出し順を一定に保つため、ノード 0 件の早期 return より前に置く
  //   （メモの引用などでノードが 0 件と 1 件以上の間を行き来しても順序が変わらない）。
  // 凡例はこのグラフに実際に出ているものだけを並べる。共有エントリの隣接グラフの
  // ように「1 ホップ」「知見」が 1 つも無い画面で全種類を並べると、出ていないものを
  // 探させることになる
  const shownKinds = useMemo(() => {
    const hops = new Set<number>();
    const knowledge = new Set<string>();
    let shared = false;
    let proposal = false;
    for (const node of data.nodes) {
      if (node.sharedKind === "shared") shared = true;
      else if (node.sharedKind === "proposal") proposal = true;
      else if (node.wikiKind) knowledge.add(node.wikiKind);
      else if (typeof node.hop === "number") hops.add(node.hop);
    }
    return { hops, knowledge, shared, proposal };
  }, [data.nodes]);

  if (data.nodes.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
        {t("panel.graph.empty")}
      </div>
    );
  }

  const legendBar = (
    <div className="px-3 py-2 border-b border-border flex items-center flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
      <span className="flex items-center gap-1">
        <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: NODE_COLORS.current }} />
        {t("panel.graph.legend.current")}
      </span>
      {shownKinds.hops.has(1) && (
        <span className="flex items-center gap-1">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: NODE_COLORS.hop1 }} />
          {t("panel.graph.legend.hop1")}
        </span>
      )}
      {shownKinds.hops.has(2) && (
        <span className="flex items-center gap-1">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: NODE_COLORS.hop2 }} />
          {t("panel.graph.legend.hop2")}
        </span>
      )}
      {shownKinds.shared && (
        <span className="flex items-center gap-1">
          <span
            className="inline-block w-2.5 h-2.5 rounded-full border border-dashed"
            style={{ backgroundColor: GRAPH_SHARED_NODE_COLOR, borderColor: GRAPH_SHARED_NODE_BORDER }}
          />
          {t("panel.graph.legend.shared")}
        </span>
      )}
      {shownKinds.proposal && (
        <span className="flex items-center gap-1">
          <span
            className="inline-block w-2.5 h-2.5 rounded-full border border-dashed"
            style={{ backgroundColor: GRAPH_PROPOSAL_NODE_COLOR, borderColor: GRAPH_PROPOSAL_NODE_BORDER }}
          />
          {t("panel.graph.legend.proposal")}
        </span>
      )}
      {KNOWLEDGE_KIND_LEGEND_ORDER.filter((kind) => shownKinds.knowledge.has(kind)).map((kind) => (
        <span key={kind} className="flex items-center gap-1">
          <span
            className="inline-block rotate-45"
            style={{ backgroundColor: knowledgeKindColor(kind), width: 8, height: 8 }}
          />
          {t(`knowledge.kind.${kind}` as any)}
        </span>
      ))}
      {hasReactions && <ReactionLegendItems />}
      <span className="ml-auto flex items-center gap-1">
        {(hasReactions || reactionsOnly) && (
          <button
            type="button"
            onClick={() => setReactionsOnly((v) => !v)}
            aria-pressed={reactionsOnly}
            data-tooltip={t("reaction.onlyHint")}
            aria-label={t("reaction.only")}
            className={`p-1 rounded transition-colors cursor-pointer ${
              reactionsOnly ? "bg-accent text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <SmilePlus size={12} />
          </button>
        )}
        {hasHop2 && (
          <span
            role="radiogroup"
            aria-label={t("panel.graph.hops")}
            className="flex items-center rounded-md bg-muted/60 p-0.5 mr-1"
          >
            {([1, 2] as const).map((hop) => (
              <button
                key={hop}
                role="radio"
                aria-checked={maxHop === hop}
                onClick={() => {
                  setMaxHop(hop);
                  writeMaxHop(hop);
                }}
                className={`px-1.5 py-0.5 rounded text-[10px] transition-colors cursor-pointer ${
                  maxHop === hop
                    ? "bg-background text-foreground shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t(`panel.graph.legend.hop${hop}` as const)}
              </button>
            ))}
          </span>
        )}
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
        <span>{t("panel.graph.stats", { nodes: String(data.nodes.length), edges: String(data.edges.length) })}</span>
        <button
          onClick={() => setExpanded((v) => !v)}
          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          data-tooltip={expanded ? t("panel.graph.collapse") : t("panel.graph.expand")}
          aria-label={expanded ? t("panel.graph.collapse") : t("panel.graph.expand")}
        >
          {expanded ? <X size={12} /> : <Maximize2 size={12} />}
        </button>
      </span>
    </div>
  );

  // 最大化したグラフで、タップしたノードのそばに出すカード
  const cardElement = (() => {
    if (!expanded || !card) return null;
    const pos = placeNodeCard(card.anchor, { width: CARD_WIDTH, height: CARD_HEIGHT }, card.box);
    const kindLabel =
      card.kind === "wiki"
        ? card.wikiKind
          ? t(`knowledge.kind.${card.wikiKind}` as any)
          : t("sidebar.knowledge")
        : card.kind === "memo"
        ? t("asset.type.memo")
        : t("globalGraph.kind.note");
    return (
      <GraphNodeCard
        title={card.title}
        kindLabel={kindLabel}
        reactionTarget={card.kind === "note" ? null : reactionTargetForGraphNode(card.nodeId, card.kind === "wiki")}
        onClose={() => setCard(null)}
        onOpen={() => {
          const { onNavigate: navigate, onOpenMemo: openMemo } = handlersRef.current;
          setCard(null);
          setExpanded(false);
          if (card.kind === "memo") openMemo?.(card.nodeId.slice("memo:".length));
          else navigate(card.kind === "wiki" ? `wiki:${card.nodeId}` : card.nodeId);
        }}
        style={{ left: pos.left, top: pos.top }}
      />
    );
  })();

  // 拡大時は portal で画面全体に重ねる
  if (expanded) {
    return createPortal(
      <div
        className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center p-6`}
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
            <div ref={containerRef} className="w-full h-full" />
            <GraphSelectionHint show={showSelectionHint} />
            {cardElement}
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div className="flex flex-col h-full" style={{ background: "var(--color-background)" }}>
      {legendBar}
      <div className="flex-1 relative">
        <div ref={containerRef} className="w-full h-full" />
        <GraphSelectionHint show={showSelectionHint} />
      </div>
    </div>
  );
}
