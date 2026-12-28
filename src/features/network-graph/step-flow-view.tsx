// ──────────────────────────────────────────────
// 手順フロービュー（React Flow 版ノードエディタ、F 案）
//
// step カードに加えて material / tool / output の Entity が独立ノードに
// なる（Storybook Proposal F で合意）。ノードが載せるのは名前と件数だけで、
// 属性とパラメータは下のテーブルパネル（= ノート側の表そのもの）で編集する。
// 表示・探索系のグラフ（ノート関係 / 全体 / アセット）は cytoscape のまま。
//
// エッジ 3 種:
//   used      entity → step   緑実線（次の手順が材料・道具として使う）
//   generates step → entity   テラコッタ実線（この手順が生成した）
//   orderOnly step → step     青点線（物質を特定しない informed_by）
//
// 接続ドラッグの意味論:
//   entity(下ポート) → step   その Entity を対象手順の入力にする（本文に同名 span 合成）
//   step(下ポート) → step     順序のみの依存（informed_by リンク）
//   出力 → 同じ名前の入力     2 つは同じ物、と示す（作った手順と使う手順の間に informed_by。
//                             generator の unification が 1 ノードにまとめる。entity-merge.ts）
//   それ以外の → entity は不可（生成関係はドキュメント側で書く）
//   何もない場所に落とす     その Entity を受け取る新しい手順を作る。ノードの上に落とした
//                             ときは作らない（つなげない相手に落としても本文は増やさない）
//
// すべての操作はコールバックで親（ActivityGraphEditor）へ委ね、
// ドキュメントを知らない（グラフは blocks+links の投影、を保つ）。
// ──────────────────────────────────────────────

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  MarkerType,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStore,
  useStoreApi,
  type Edge,
  type IsValidConnection,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { LayoutGrid, Plus, SlidersHorizontal, Tag, Trash2, Unlink } from "lucide-react";
import { t } from "../../i18n";
import { LINK_TYPE_META, getLinkTypeLabel } from "../block-link/link-types";
import { computeStepDistinguishers, type FlowEntity, type FlowGraphData, type FlowGroup, type FlowNoteRef, type FlowStep } from "./activity-graph-adapter";
import { layoutStepFlow, type ElkLayoutNode } from "./elk-flow-layout";
import { fitBandsToMembers, toAbsoluteLayout } from "./flow-bands";
import { StepNodeCard } from "./step-node-card";
import { edgeTypes as memoEdgeTypes, MEMO_EDGE_TYPE } from "./memo-edge";
import { decideEdgeMenu, pointToRect, withEdgeMemo, type EdgeMemos, type EdgePopoverActions, type InputEdgeAction, type StepEdgeActions } from "./edge-memo";
import type { StepMemos } from "./step-memo";
import type { Rect } from "../../ui/floating-position";
import type { MemoSourceEdge } from "../mobile-capture";
import { stepFlowFitPadding, stepFlowHintClearance, stepFlowToolbarClearance } from "./step-flow-fit";
import { useRevealOnOpen } from "./use-reveal-on-open";
import { revealViewport, type RevealRect } from "./step-flow-reveal";
import { useDockAvoid } from "../note-tools/NoteToolsDock";
import { EntityFlowNode } from "./entity-flow-node";
import { GroupFlowNode } from "./group-flow-node";
import { FlowStepPanel, type FlowSelection, type SectionKind, type StepPanelData } from "./flow-attribute-table";
import { KIND_PALETTE } from "./flow-palette";
import { useGraphDataKey, useGraphRenderKey, useGraphStructureKey } from "./graph-identity";
import { GraphSelectionHint, GRAPH_HINT_BOTTOM } from "./GraphSelectionHint";
import { plannedSourceId } from "./planned-edge-source";
import { judgeEntityMerge } from "./entity-merge";
import { fitInside, intersectRects } from "./edge-menu-position";
import { nextLayoutRequest } from "./step-flow-layout-gate";
import { seedUnplacedFlowNodes, useGraphLayout } from "./use-graph-layout";
import { ResizeHandle } from "../../components/ResizeHandle";
import { useResizableWidth } from "../../hooks/use-resizable-width";
import { useResizableHeight } from "../../hooks/use-resizable-height";
import { ownGet, ownSet } from "../../lib/own-table";

const ACTIVITY_BLUE = KIND_PALETTE.activity.main;
const MATERIAL_GREEN = KIND_PALETTE.material.main;
const OUTPUT_TERRACOTTA = KIND_PALETTE.output.main;
const DANGER = "var(--color-destructive)";
/** 工程フローの broken エッジ（cross-note 参照が解決できない）用の薄い色 */
const BROKEN_COLOR = "var(--color-text-tertiary)";
/** 計画ノートの工程フロー専用: 予定の線（灰色の点線） */
export const PLANNED_COLOR = "var(--color-muted-foreground)";
/** 実績が予定どおりだった線（緑の実線） */
export const PLAN_AS_PLANNED_COLOR = "var(--forest)";
/** 実績はあるが予定に無かった線（琥珀の実線） */
export const PLAN_UNPLANNED_COLOR = "var(--amber)";

/**
 * derived エッジ（prov:wasDerivedFrom）の色とラベルを、元のブロック間リンク種別で
 * 出し分ける。generator.ts の wasDerivedFrom は 3 由来を区別なく生成するため
 * （derived_from / reproduction_of / used・generated の Activity 未解決フォールバック）、
 * FlowEdge.linkType（無指定=derived_from）を見て block-link 側の
 * LINK_TYPE_META と同じ色分けに揃える。
 */
function derivedEdgeVisual(linkType?: string): { color: string; label: string } {
  switch (linkType) {
    case "reproduction_of":
      return { color: LINK_TYPE_META.reproduction_of.color, label: getLinkTypeLabel("reproduction_of") };
    case "used":
      return { color: LINK_TYPE_META.used.color, label: getLinkTypeLabel("used") };
    case "generated":
      return { color: LINK_TYPE_META.generated.color, label: getLinkTypeLabel("generated") };
    default:
      return { color: LINK_TYPE_META.derived_from.color, label: t("activityGraph.derivedFrom") };
  }
}

/**
 * onConnectSteps の戻り値。error があれば画面上部にバナーで表示する。
 * "cycle_detected" は固定文言（t("step.cycleBlocked")）、それ以外の文字列は
 * そのまま表示する（plan-flow-editor.tsx の循環メッセージ等、呼び出し側が
 * 文脈に応じた文言を組み立てられるようにするため）
 */
export type ConnectResult = { error: string | null };

/**
 * カードから追加できる要素の種類（本文への写像はエディタ側 STYLE_KEY を参照）。
 * パラメータは含まない — step のパラメータはテーブルパネルの列として足す。
 */
export type EntityKind = "material" | "tool" | "output";

export type StepFlowViewProps = {
  graph: FlowGraphData;
  /** step → step の順序のみ依存（informed_by）。拒否理由を返すと画面に表示する */
  onConnectSteps?: (producer: string, consumer: string) => ConnectResult | void;
  /** orderOnly エッジの削除（deletable なものだけ呼ばれる） */
  onRemoveOrderEdge?: (producer: string, consumer: string) => void;
  /** entity → step 接続: その Entity を対象手順の入力にする（entityNodeId は provDoc の @id） */
  onConnectEntityToStep?: (entityNodeId: string, stepBlockId: string) => void;
  /**
   * 出力の Entity を同じ名前の入力の Entity に落とした: 2 つは同じ物。使う手順それぞれと
   * 作った手順の間に informed_by を張る（1 本も張れなかったら拒否理由を返す）
   */
  onMergeEntities?: (producer: string, consumers: string[]) => ConnectResult | void;
  /** entity の下ポートを空白へドロップ: その Entity を受け取る新しい手順を作る */
  onCreateStepFromEntity?: (entityNodeId: string) => void;
  /** ツールバーの「+ 手順」。省略時はボタンを出さない */
  onAddActivity?: () => void;
  /** 「+ 手順を追加」の文言差し替え（計画ノートの工程フローでは「+ 工程を追加」）。省略時は既定文言 */
  addActivityLabel?: string;
  /** step カードのリネーム確定 */
  onRenameActivity?: (blockId: string, title: string) => void;
  /** step カードからの削除（step の中身ごと消える） */
  onDeleteActivity?: (blockId: string) => void;
  /** step カードの「本文へ」 */
  onJumpToBlock?: (blockId: string) => void;
  /** 別ノート由来の step / input から参照元ノートを開く */
  onOpenExternalNote?: (noteId: string) => void;
  /**
   * 工程ノード（FlowStep.noteRef 付き）の「ノートを開く / 作る」ボタン。noteId が
   * あれば開く、無ければ（未作成行）作る、の判断は呼び出し側が行う。
   */
  onOpenNoteRef?: (ref: FlowNoteRef, step: FlowStep) => void;
  /** 工程ノードのボタンの文言とアイコンの差し替え（系譜は「下に展開」）。未指定なら「ノートを開く / 作る」 */
  noteRefAction?: { label: string; icon: "open" | "expand" };
  /** noteRef.action が "open" のときのボタンと、帯の openRef ボタンの文言。未指定なら「ノートを開く」 */
  noteRefOpenLabel?: string;
  /** step が 1 つも無いときの案内文。省略時は activityGraph.emptyHint */
  emptyHint?: string;
  /** 同じく空状態の見出し。省略時は activityGraph.emptyTitle */
  emptyTitle?: string;
  /**
   * 工程ノード（noteRef）同士の接続を許す（計画ノートの工程フローで予定の線を引く）。
   * true のとき noteRef ノードのハンドルが掴めるようになり、step → step の接続は
   * onConnectSteps に渡る。entity → noteRef の接続は許さない
   */
  connectNoteRefs?: boolean;
  /** planned エッジの削除（線を選んで「予定を外す」） */
  onRemovePlannedEdge?: (producer: string, consumer: string) => void;
  /** ステップとステップの間の線で、間に入れる・移す・外す。null なら出さない（ステップの図の編集だけが渡す） */
  getStepEdgeActions?: (from: string, to: string) => StepEdgeActions | null;
  /** どのステップも作っていない材料・道具の線を、そのステップから外す。null なら外せない線 */
  getInputEdgeAction?: (entityNodeId: string, stepId: string) => InputEdgeAction | null;
  /**
   * 工程の組（FlowEdge.pair）に線の名前を付ける。空文字なら外す。渡すと、組を持つ線を
   * 選んだメニューに「名前を付ける」が出る（計画ノートの工程フロー）
   */
  onSetEdgeLabel?: (producer: string, consumer: string, label: string) => void;
  /** 線の名前の入力候補（同じ計画で使った名前） */
  edgeLabelSuggestions?: string[];
  /**
   * 接続できないフロー（計画ノートの工程フロー）で、線が 1 本も無いときに下中央へ
   * 薄く出す案内。「線はどこで引くか」を伝える。dragHint と同じ場所・同じ条件
   */
  staticHint?: string;
  /**
   * 線（つながり）のメモ。渡すと、メモのある線に付箋＋件数の印が付き、線を押したメニューに
   * 「メモ」が出る。渡さなければ何も変わらない（5 画面で共有している部品なので、系譜・
   * プロセス一覧・共有表示は渡さない。手順グラフと工程グラフの編集だけが渡す）
   */
  edgeMemos?: EdgeMemos;
  /**
   * ステップ（手順のカード）のメモ。渡すと、ブロックにメモの付いたステップのカードに件数の印が付き、
   * 押すとメモの小窓が開く。渡さなければ何も変わらない（作業手順グラフの編集だけが渡す）
   */
  stepMemos?: StepMemos;
  /** 削除確認に出す「中身のブロック数」 */
  getStepContentCount?: (blockId: string) => number;
  /** 共有行の「表に追加」: その step の kind 表に行を書く（表が無ければ作る） */
  onAddEntity?: (blockId: string, kind: EntityKind, text: string) => void;
  /** entityId 指定のリネーム（Entity 名・属性行・step パラメータ行の共通機構） */
  onRenameEntity?: (entityId: string, text: string) => void;
  /** entityId 指定の削除（同上） */
  onRemoveEntity?: (entityId: string) => void;
  /** テーブル行 Entity: 行の名前（1 列目）の書き換え */
  onRenameTableRow?: (blockId: string, rowName: string, newName: string) => void;
  /** テーブル行 Entity: 行の削除 */
  onRemoveTableRow?: (blockId: string, rowName: string) => void;
  /** 属性テーブルの置き場所。below = グラフの下（右パネル）、side = 右横（全画面） */
  tableLayout?: "below" | "side";
  /**
   * 手動配置を保存するスコープ（provFlowScope(noteId)）。
   * 指定するとノードをドラッグで動かせるようになり、並びが保存・復元される。
   * 未指定なら従来どおり自動レイアウト専用（ドラッグ不可）。
   */
  layoutScope?: string | null;
  /**
   * 使われ方。"preview" はプロセス一覧の右ペインのように、構造だけを見せて
   * 編集させない場所で使う: 属性テーブルを畳み、初期表示で縮小しすぎない
   * （収まりきらない長い手順は読める大きさのままスクロールで追う）。
   */
  variant?: "editor" | "preview";
  /**
   * 右上のツールバー。"layoutOnly" は「整列」だけ（パラメータの切り替えを出さない）。
   * 来歴の図のように狭い枠で、ボタンが図に重なる場所で使う。既定は "full"
   */
  toolbar?: "full" | "layoutOnly";
  /**
   * 全体を収めるときの縮小の下限。未指定なら variant の既定（preview 0.55 / editor 0.2）。
   * 来歴の図のように狭い枠で、図全体を見せたいときに下げる
   */
  fitMinZoom?: number;
  /** 選択の裏にある step の中身（全テーブル + 本文 span 由来）を読む */
  getPanelFor?: (selection: FlowSelection) => StepPanelData | null;
  /** 属性パネルに描くセクション。既定は 4 種すべて（計画ノートの工程パネルは attribute だけ） */
  panelSections?: SectionKind[];
  onSetCell?: (blockId: string, rowIndex: number, colIndex: number, value: string) => void;
  /** 画像セルから画像だけを外す（テキスト・行 ID は残す） */
  onRemoveCellImage?: (blockId: string, rowIndex: number, colIndex: number) => void;
  onRenameColumn?: (blockId: string, colIndex: number, name: string) => void;
  onAddColumn?: (blockId: string, name: string) => void;
  onRemoveColumn?: (blockId: string, colIndex: number) => void;
  onAddRow?: (blockId: string, name: string) => void;
  /** 空セクションの「表を追加」: 空の表をラベル付きで作る */
  onCreateSectionTable?: (stepBlockId: string, kind: "attribute" | EntityKind, name: string) => void;
  onMoveEntityToTable?: (entityNodeId: string) => void;
  onMoveParamToTable?: (stepBlockId: string, entityId: string, key: string, value: string) => void;
};

const nodeTypes = { step: StepNodeCard, entity: EntityFlowNode, band: GroupFlowNode };

/** プレビューで先頭に寄せるときの上余白 */
const PREVIEW_TOP_PADDING = 24;

// 実測待ちで ELK を流せなかったときに、次フレームで様子を見る上限。
// dimensions change が来ない経路（非表示でマウント → 表示など）でも自力で
// 追いつけるようにするためのもので、無限に回さないための上限でもある
const LAYOUT_RETRY_FRAMES = 60;
/** パラメータ展開の記憶キー（端末ごと・ノート横断） */
const SHOW_PARAMS_KEY = "graphium:stepFlowShowParams";

const toolbarBtnStyle = (color: string): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  padding: "4px 10px",
  fontSize: 12,
  fontWeight: 600,
  // 細いパネルでボタンの中の語が割れないように（折り返すのはボタン単位）
  whiteSpace: "nowrap",
  color,
  background: "var(--color-card)",
  border: "1px solid var(--color-border)",
  borderRadius: 6,
  cursor: "pointer",
  boxShadow: "0 1px 3px rgba(30, 20, 10, 0.08)",
});

/** 線のメニューの 1 行 */
const edgeMenuItemStyle = (color: string): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "5px 10px",
  fontSize: 12,
  fontWeight: 600,
  color,
  background: "transparent",
  border: "none",
  borderRadius: 6,
  cursor: "pointer",
  whiteSpace: "nowrap",
});

/** 材料・道具をステップから外す 1 行。表の行が消えるときは、1 回目で確かめる */
function InputEdgeMenuItem({ action, onDone }: { action: InputEdgeAction; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <button
      type="button"
      data-test="inputEdgeRemove"
      onClick={() => {
        if (action.inTable && !confirming) {
          setConfirming(true);
          return;
        }
        onDone();
        action.onRemove();
      }}
      style={{ ...edgeMenuItemStyle(DANGER), maxWidth: 280 }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-error-bg)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      <Unlink size={14} style={{ flexShrink: 0 }} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
        {confirming ? t("stepEdge.removeRowConfirm") : t("stepEdge.removeInput", { name: action.name })}
      </span>
    </button>
  );
}

type FlowRfEdge = Edge<{
  kind: string;
  deletable: boolean;
  /** 工程フロー: この線が結ぶ工程の組と、付いている線の名前（FlowEdge.pair / userLabel） */
  pair?: { from: string; to: string };
  userLabel?: string;
  /** 線のメモ（edgeMemos を渡した画面だけ）。付け先と、メモのある線の印に渡す値 */
  memoTarget?: MemoSourceEdge;
  memoCount?: number;
  hasLabel?: boolean;
  canWrite?: boolean;
  onOpenMemo?: (anchor: Rect) => void;
}>;

const EDGE_STYLES: Record<string, Partial<Edge>> = {
  used: {
    style: { stroke: MATERIAL_GREEN, strokeWidth: 1.5 },
    markerEnd: { type: MarkerType.ArrowClosed, color: MATERIAL_GREEN, width: 16, height: 16 },
  },
  generates: {
    style: { stroke: OUTPUT_TERRACOTTA, strokeWidth: 1.5 },
    markerEnd: { type: MarkerType.ArrowClosed, color: OUTPUT_TERRACOTTA, width: 16, height: 16 },
  },
  orderOnly: {
    style: { stroke: ACTIVITY_BLUE, strokeWidth: 1.5, strokeDasharray: "6 4" },
    markerEnd: { type: MarkerType.ArrowClosed, color: ACTIVITY_BLUE, width: 16, height: 16 },
  },
  planned: {
    style: { stroke: PLANNED_COLOR, strokeWidth: 1.5, strokeDasharray: "5 4" },
    markerEnd: { type: MarkerType.ArrowClosed, color: PLANNED_COLOR, width: 16, height: 16 },
  },
  external: {
    style: { stroke: OUTPUT_TERRACOTTA, strokeWidth: 1.5, strokeDasharray: "5 4" },
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: OUTPUT_TERRACOTTA,
      width: 16,
      height: 16,
    },
  },
  // derived は linkType で色が分かれるため EDGE_STYLES では定義せず、
  // setEdges 内で derivedEdgeVisual() から動的に組み立てる
};

/**
 * 接続の端点として使える step か。別ノート由来（externalOrigin）は常に不可
 * （このノートの本文に書き込む対象ではない）。工程ノート（noteRef）は、
 * connectNoteRefs が有効な工程フロー（予定の線を引く画面）でだけ許す
 */
function isEditableStep(graph: FlowGraphData, id: string, connectNoteRefs = false): boolean {
  return graph.steps.some(
    (step) =>
      step.id === id &&
      !step.externalOrigin &&
      // 工程ノードは connectNoteRefs のときだけ。同名の行（duplicateName）は予定が行名で
      // 保存されるため、引いても 1 番目の同名行に付け替わってしまう。端点にしない
      (!step.noteRef || (connectNoteRefs && step.noteRef.state !== "duplicateName")),
  );
}

/** 帯ノードの id（"group:" + 表の blockId） */
function groupNodeId(groupId: string): string {
  return `group:${groupId}`;
}

/** 帯 1 つとその外側の帯（parent を辿る）を、内側 → 外側の順で返す。循環は打ち切る */
function groupChain(group: FlowGroup): FlowGroup[] {
  const chain: FlowGroup[] = [];
  const seen = new Set<string>();
  for (let g: FlowGroup | undefined = group; g && !seen.has(g.id); g = g.parent) {
    seen.add(g.id);
    chain.push(g);
  }
  return chain;
}

/**
 * React Flow のノードが属する帯ノードの id。工程ノードの step.group、材料・出力の entity.group、
 * 帯ノード自身は外側の帯（data.parentBand）。無ければ null
 */
export function bandOfNode(n: Node): string | null {
  const data = n.data as { activity?: FlowStep; entity?: FlowEntity; parentBand?: string | null } | undefined;
  if (n.type === "band") return data?.parentBand ?? null;
  let group: FlowGroup | undefined;
  if (n.type === "step") group = data?.activity?.group;
  else if (n.type === "entity") group = data?.entity?.group;
  return group ? groupNodeId(group.id) : null;
}

/** グラフに登場する帯ノード id の集合（step.group / entity.group と、その外側の帯から重複なく集める） */
export function groupNodeIdsOf(graph: Pick<FlowGraphData, "steps" | "entities">): string[] {
  const ids = new Set<string>();
  for (const s of graph.steps) if (s.group) for (const g of groupChain(s.group)) ids.add(groupNodeId(g.id));
  for (const e of graph.entities) if (e.group) for (const g of groupChain(e.group)) ids.add(groupNodeId(g.id));
  return [...ids];
}

function StepFlowCanvas({
  graph,
  onConnectSteps,
  onRemoveOrderEdge,
  onConnectEntityToStep,
  onMergeEntities,
  onCreateStepFromEntity,
  onAddActivity,
  addActivityLabel,
  onRenameActivity,
  onDeleteActivity,
  onJumpToBlock,
  onOpenExternalNote,
  onOpenNoteRef,
  noteRefAction,
  noteRefOpenLabel,
  emptyHint,
  emptyTitle,
  connectNoteRefs = false,
  onRemovePlannedEdge,
  getStepEdgeActions,
  getInputEdgeAction,
  onSetEdgeLabel,
  edgeLabelSuggestions,
  staticHint,
  edgeMemos,
  stepMemos,
  getStepContentCount,
  onAddEntity,
  onRenameEntity,
  onRemoveEntity,
  onRenameTableRow,
  onRemoveTableRow,
  tableLayout = "below",
  layoutScope = null,
  variant = "editor",
  toolbar = "full",
  fitMinZoom: fitMinZoomProp,
  getPanelFor,
  panelSections,
  onSetCell,
  onRemoveCellImage,
  onRenameColumn,
  onAddColumn,
  onRemoveColumn,
  onAddRow,
  onCreateSectionTable,
  onMoveEntityToTable,
  onMoveParamToTable,
}: StepFlowViewProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowRfEdge>([]);
  // グラフが変わったら次に全ノードの実測サイズが揃った時点で ELK を流す。
  // useNodesInitialized は「後からノードを流し込む」経路で true にならない
  // ことがある（実測）ため、dimensions change 駆動 + 即時チェックの二段構えにする。
  //
  // この旗は「まだ ELK を適用できていない要求」を表す。下ろしていいのは
  // 適用できたとき・ドラッグで人の意思が勝ったとき・手動配置を採用したときだけ。
  // 「形が変わっていない」だけで下ろすと、実測待ちの要求が消えて二度と並ばない
  const needsLayoutRef = useRef(false);
  // 実測待ちで見送った回数と、予約中の再試行フレーム
  const layoutRetryRef = useRef(0);
  const layoutRetryRafRef = useRef<number | null>(null);
  // 線のメニュー（クリックで開く。即削除しないことで誤操作を防ぐ）。
  // remove: 削除口（orderOnly / planned）。pair: 線の名前を付けられる工程の組
  const [edgeMenu, setEdgeMenu] = useState<{
    source: string;
    target: string;
    x: number;
    y: number;
    remove: "orderOnly" | "planned" | null;
    pair: { from: string; to: string } | null;
    userLabel: string;
    /** 材料・道具をステップから外す操作（外せる線だけ） */
    input: InputEdgeAction | null;
  } | null>(null);
  // 線の名前の入力中の値（null = 入力欄を開いていない）
  const ime = useImeEnterGuard();
  const [edgeLabelDraft, setEdgeLabelDraft] = useState<string | null>(null);
  const edgeLabelListId = useId();
  useEffect(() => {
    setEdgeLabelDraft(null);
  }, [edgeMenu]);
  // メニューが端で切れないよう、実寸を測って内側へ押し戻した量（メニューごとに測り直す）
  const edgeMenuElRef = useRef<HTMLDivElement>(null);
  const [edgeMenuShift, setEdgeMenuShift] = useState<{ menu: unknown; dx: number; dy: number } | null>(null);
  useLayoutEffect(() => {
    const el = edgeMenuElRef.current;
    const wrap = wrapperRef.current;
    if (!edgeMenu || !el || !wrap) return;
    const cur = edgeMenuShift?.menu === edgeMenu ? edgeMenuShift : null;
    const r = el.getBoundingClientRect();
    // いま適用している移動量を引いて、押し戻す前の位置で判定する
    const base = { left: r.left - (cur?.dx ?? 0), top: r.top - (cur?.dy ?? 0), right: r.right - (cur?.dx ?? 0), bottom: r.bottom - (cur?.dy ?? 0) };
    const w = wrap.getBoundingClientRect();
    const bounds = intersectRects(
      { left: w.left, top: w.top, right: w.right, bottom: w.bottom },
      { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
    );
    const { dx, dy } = fitInside(base, bounds);
    if (dx !== (cur?.dx ?? 0) || dy !== (cur?.dy ?? 0)) setEdgeMenuShift({ menu: edgeMenu, dx, dy });
    // 「名前を付ける」で入力欄に切り替わるとメニューの幅が変わるので、そのときも測り直す
  }, [edgeMenu, edgeMenuShift, edgeLabelDraft]);
  // ドラッグ接続を拒否したときの警告。message は onConnectSteps の error をそのまま
  // 出す（"cycle_detected" だけは固定文言に差し替える）。null = 非表示
  const [connectWarn, setConnectWarn] = useState<{ at: number; message: string } | null>(null);
  // 属性テーブルに出す選択中ノード。グラフ再生成でノードが作り直されても
  // 選択は保つ（属性を足した直後にテーブルが空へ戻らないように）
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  // 前回のノード id 一覧。選択中のノードが消えたとき、入れ替わりで現れた
  // ノードへ選択を引き継ぐために使う（表に移す・行のリネームで id が変わる）
  // パラメータの展開はビューの読み方（形を見る / 条件を読む）の切り替えなので、
  // ノートではなく端末の設定として覚える。ref も持つのは、ノード再構築の
  // useEffect が showParams を依存に取らずに最新値を読めるようにするため
  const [showParams, setShowParams] = useState<boolean>(() => {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(SHOW_PARAMS_KEY) === "1";
  });
  const showParamsRef = useRef(showParams);
  showParamsRef.current = showParams;
  // カードの中身が変わったときは、React Flow が測り直した後にもう一度並べ直す。
  // 直後の 1 回は古い実測値で走ってしまい、そのままだと配置がずれたまま残る
  const relayoutAfterResizeRef = useRef(false);

  const prevNodeIdsRef = useRef<Set<string>>(new Set());
  const { fitView, getNodes, getViewport, setViewport } = useReactFlow();
  // 枠の高さ（fit の上余白は「従来の割合分」と「ボタン群を避ける分」の大きい方になる）
  const frameHeight = useStore((s) => s.height);
  const storeApi = useStoreApi();

  // ── 手動配置の保存（ノート周辺グラフと同じ仕組み・同じ保存先）──
  //
  // 保存済みの座標があるノードはその位置に戻し、ELK は流さない。1 つノードが
  // 増えただけで手で整えた並びが崩れないようにするため（Cytoscape 側と同じ方針）。
  const {
    ready: layoutReady,
    positions: savedPositions,
    save: saveLayout,
    reset: resetLayout,
    hasSaved: hasSavedLayout,
    resetSeq: layoutResetSeq,
    showSelectionHint,
  } = useGraphLayout(layoutScope);
  // 下端の案内は 1 つずつ出す。手順がまだ 1 本もつながっていない間はつなぎ方（接続できない
  // フローは staticHint）を出し、範囲選択の案内は線を引いてから出す。両方を出すと、細いパネルで
  // 接続ヒントが 2〜3 行に折り返し、1 行分上げた範囲選択の案内と重なってどちらも読めなかった
  const connectHint =
    variant !== "preview" && graph.steps.length > 0 && graph.edges.length === 0
      ? (onConnectSteps || onConnectEntityToStep ? t("activityGraph.dragHint") : staticHint) || null
      : null;
  const selectionHintShown = showSelectionHint && !connectHint;
  // 出ている案内の実際の高さ。fit はその上端の外まで避ける（折り返した接続ヒントにも被らない）
  const [bottomHintEl, setBottomHintEl] = useState<HTMLDivElement | null>(null);
  const [bottomHintHeight, setBottomHintHeight] = useState(0);
  useEffect(() => {
    if (!bottomHintEl) {
      setBottomHintHeight(0);
      return;
    }
    const measure = () => setBottomHintHeight(Math.round(bottomHintEl.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(bottomHintEl);
    return () => ro.disconnect();
  }, [bottomHintEl]);
  const hintClearance = stepFlowHintClearance(!!connectHint || selectionHintShown, GRAPH_HINT_BOTTOM, bottomHintHeight);
  const hintClearanceRef = useRef(hintClearance);
  hintClearanceRef.current = hintClearance;
  // 右上のボタン群（Panel）の実際の高さ。細いパネルでは折り返して 2〜3 行になるので、
  // fit の上余白は 1 行前提の固定値でなく、この実測から決める（測れるまでは 0 = 従来の 56px）
  const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
  const [toolbarHeight, setToolbarHeight] = useState(0);
  const toolbarHeightRef = useRef(0);
  toolbarHeightRef.current = toolbarHeight;
  useEffect(() => {
    if (!toolbarEl) return;
    const measure = () => setToolbarHeight(Math.round(toolbarEl.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(toolbarEl);
    return () => ro.disconnect();
  }, [toolbarEl]);
  // ノード再構築 effect の依存には入れない（保存のたびに参照が変わり、
  // ドラッグ → 保存 → 再構築のループになる）
  const savedPositionsRef = useRef(savedPositions);
  savedPositionsRef.current = savedPositions;
  const saveLayoutRef = useRef(saveLayout);
  saveLayoutRef.current = saveLayout;
  // 手動配置を使っている間は ELK を走らせない。resetLayout でこの旗が下りる
  const usingSavedLayoutRef = useRef(false);
  // ユーザーがノードを掴んだ。走っている（非同期の）ELK の結果は捨てる —
  // ELK は Promise で返ってくるので、ドラッグ中に解決すると位置を上書きして
  // 「動かしたのに元の場所へ戻る」になる。掴んだ時点で人の意思の方が新しい
  const layoutAbandonedRef = useRef(false);
  // プレビューは全体を収めるより読めることを優先する
  const fitMinZoom = fitMinZoomProp ?? (variant === "preview" ? 0.55 : 0.2);
  // 接続判定用に最新の graph を ref でも持つ（cy 初期化不要の React Flow でも
  // コールバック安定化のため）
  const graphRef = useRef(graph);
  graphRef.current = graph;
  // 線のメモ。ノード・線の再構築 effect は ref 経由で最新を読む（口の参照が変わるたびに再構築しない）。
  // 件数や付け先が変わったときだけ組み直すため、線ごとの件数を畳んだ印を依存に入れる
  const edgeMemosRef = useRef(edgeMemos);
  edgeMemosRef.current = edgeMemos;
  // ステップのメモも同じ。件数が変わったときだけ組み直すため、ステップごとの件数を畳んだ印を依存に入れる
  const stepMemosRef = useRef(stepMemos);
  stepMemosRef.current = stepMemos;
  const stepMemoSig = useMemo(() => {
    if (!stepMemos) return "";
    const eligible = (s: FlowStep) => !s.externalOrigin && !s.noteRef;
    return graph.steps
      .filter(eligible)
      .map((s) => `${s.id}=${stepMemos.count(s.id)}`)
      .join("|") + (stepMemos.canWrite ? "|w" : "");
  }, [graph.steps, stepMemos]);
  // 線の操作（名前・削除）の最新の口。メモの小窓の見出しに渡す操作は、押した時点のこれを読む
  const edgeHandlersRef = useRef({ onSetEdgeLabel, onRemoveOrderEdge, onRemovePlannedEdge, edgeLabelSuggestions, getStepEdgeActions });
  edgeHandlersRef.current = { onSetEdgeLabel, onRemoveOrderEdge, onRemovePlannedEdge, edgeLabelSuggestions, getStepEdgeActions };
  /** メモの小窓の見出しに置く線の操作。読むだけの画面・操作できる線でなければ undefined */
  const popoverActionsFor = (edge: {
    kind: string | undefined;
    deletable: boolean;
    pair: { from: string; to: string } | null | undefined;
    userLabel: string | undefined;
    source: string;
    target: string;
    /** 線の両端の組（ステップの図では作ったステップ → 使うステップ） */
    ends: MemoSourceEdge | null;
  }): EdgePopoverActions | undefined => {
    const h = edgeHandlersRef.current;
    if (!edgeMemosRef.current?.canWrite) return undefined;
    const d = decideEdgeMenu({
      kind: edge.kind,
      deletable: edge.deletable,
      canRemoveOrder: !!h.onRemoveOrderEdge,
      canRemovePlanned: !!h.onRemovePlannedEdge,
      pair: h.onSetEdgeLabel && edge.pair ? edge.pair : null,
    });
    const step = edge.ends?.graph === "steps" ? h.getStepEdgeActions?.(edge.ends.from, edge.ends.to) : null;
    if (step) return { step, pair: null, userLabel: "", remove: null };
    if (!d) return undefined;
    const { pair } = d;
    return {
      pair,
      userLabel: edge.userLabel ?? "",
      onSetLabel: pair && h.onSetEdgeLabel ? (label) => h.onSetEdgeLabel?.(pair.from, pair.to, label) : undefined,
      labelSuggestions: h.edgeLabelSuggestions,
      remove: d.remove,
      onRemove: d.remove
        ? () =>
            d.remove === "planned"
              ? h.onRemovePlannedEdge?.(edge.source, edge.target)
              : h.onRemoveOrderEdge?.(edge.source, edge.target)
        : undefined,
    };
  };
  const edgeMemoSig = useMemo(() => {
    if (!edgeMemos) return "";
    return graph.edges
      .map((e) => {
        const target = edgeMemos.target(e);
        return target ? `${e.id}=${edgeMemos.count(target)}` : "";
      })
      .join("|");
  }, [graph.edges, edgeMemos]);
  // ノードを作り直すかは中身で決める。graph は PROV の再生成のたびに新しい
  // オブジェクトになるので、参照を依存にすると入力のたびに ELK が流れてノードが動く
  const graphKey = useGraphDataKey(graph);
  // 並べ直すのは「形が変わったとき」だけ。名前や件数が変わっただけで ELK を
  // 流すと、入力のたびにノードが動いて読めなくなる
  const structureKey = useGraphStructureKey(
    [...graph.steps.map((x) => x.id), ...graph.entities.map((x) => x.id), ...groupNodeIdsOf(graph)],
    graph.edges,
  );
  // ドラッグ中と読み込み中の連続変化は、作り直しを待たせて 1 回にする
  // （ドラッグ中に作り直すと position が prevPos 由来に戻り、途中の位置が失われる）
  const { renderKey, beginDrag, endDrag } = useGraphRenderKey(graphKey, structureKey);
  const lastStructureRef = useRef<string | null>(null);

  useEffect(() => {
    if (!connectWarn) return;
    const id = setTimeout(() => setConnectWarn(null), 3000);
    return () => clearTimeout(id);
  }, [connectWarn]);

  // 工程フローの線の凡例。グラフに出ている種類だけ（予定の線が 1 本も無い計画では何も出ない）
  const planLegendItems = (() => {
    const items: { key: string; label: string; color: string; dashed: boolean }[] = [];
    if (graph.edges.some((e) => e.kind === "planned")) {
      items.push({ key: "planned", label: t("planFlow.planned"), color: PLANNED_COLOR, dashed: true });
    }
    if (graph.edges.some((e) => e.kind === "used" && e.plan === "asPlanned")) {
      items.push({ key: "asPlanned", label: t("planFlow.asPlanned"), color: PLAN_AS_PLANNED_COLOR, dashed: false });
    }
    if (graph.edges.some((e) => e.kind === "used" && e.plan === "unplanned")) {
      items.push({ key: "unplanned", label: t("planFlow.unplanned"), color: PLAN_UNPLANNED_COLOR, dashed: false });
    }
    return items;
  })();

  // onConnectSteps の error をバナー文言へ変換。"cycle_detected" だけ固定文言、
  // それ以外（plan-flow-editor.tsx の循環メッセージ等）はそのまま表示する
  const showConnectError = useCallback((error: string) => {
    setConnectWarn({ at: Date.now(), message: error === "cycle_detected" ? t("step.cycleBlocked") : error });
  }, []);

  // ── FlowGraphData → React Flow の nodes / edges 同期 ──
  useEffect(() => {
    // 保存済みの配置を読み終えるまで組まない。先に ELK で組むと、復元のたびに
    // ノードが並べ直されて見える
    if (!layoutReady) return;
    setEdgeMenu(null);
    // 選択中ノードが消えた場合、同じ更新で新しく現れたノードが 1 つだけなら
    // それが「同じもの」の付け替え（表に移した・行名を変えた）なので選択を移す
    const currentIds = new Set<string>([
      ...graph.steps.map((s) => s.id),
      ...graph.entities.map((e) => e.id),
    ]);
    const prevIds = prevNodeIdsRef.current;
    const sel = selectedIdRef.current;
    if (sel && prevIds.size > 0 && !currentIds.has(sel)) {
      const appeared = [...currentIds].filter((id) => !prevIds.has(id));
      const next = appeared.length === 1 ? appeared[0] : null;
      selectedIdRef.current = next;
      setSelectedId(next);
    }
    prevNodeIdsRef.current = currentIds;
    setNodes((prev: Node[]) => {
      const prevPos = new Map(prev.map((n) => [n.id, n.position]));
      // 実測サイズも引き継ぐ。ノードを新しいオブジェクトに作り直すと React Flow は
      // measured の無いノードを「未計測」として visibility: hidden にし、再計測 →
      // dimensions change → ELK → fitView が一周するまで見えない。コールバックの
      // 参照が変わっただけの再構築でその一周を毎回やると、ノードが消えたままになる
      const prevMeasured = new Map(prev.map((n) => [n.id, n.measured]));
      // 帯ノードの直前の style（width/height）。measured と同じ理由で引き継ぐ
      const prevStyle = new Map(prev.map((n) => [n.id, n.style]));
      // 保存済みの座標。スコープが無い文脈（プレビュー等）では常に null。
      // 工程ノードは帯があっても絶対座標で持つ（帯は後から中のノードを囲んで決める）ので、
      // 帯の有無にかかわらずそのまま使える
      const saved = savedPositionsRef.current;
      const nodesAreDraggable = !!layoutScope;
      // 同名ステップ（条件違いの並列ラン）を見分けるためのパラメータ
      const distinguishers = computeStepDistinguishers(graph.steps);
      const showParams = showParamsRef.current;

      // 帯ノード（重複なし、表の出現順）。先頭に置く（背面表示は zIndex で担保）
      const groupsById = new Map<string, FlowGroup>();
      const addGroup = (group: FlowGroup | undefined) => {
        if (!group) return;
        for (const g of groupChain(group)) if (!groupsById.has(g.id)) groupsById.set(g.id, g);
      };
      for (const s of graph.steps) addGroup(s.group);
      for (const e of graph.entities) addGroup(e.group);
      // 外側（depth が浅い）を先に描く → 内側が上に重なる。同じ深さは表の出現順
      const groups = [...groupsById.values()].sort(
        (a, b) => (a.depth ?? 0) - (b.depth ?? 0) || a.index - b.index,
      );
      // 帯の onOpenRef 用: 帯の中の工程。中身が帯だけなら子孫の帯の工程、無ければ先頭の工程に落とす
      const stepForGroup = (gid: string) => {
        const direct = graph.steps.find((x) => x.group?.id === gid);
        if (direct) return direct;
        const nested = graph.steps.find((x) => x.group && groupChain(x.group).some((c) => c.id === gid));
        return nested ?? graph.steps[0];
      };
      const groupNodes: Node[] = groups.map((g) => {
        const gid = groupNodeId(g.id);
        const prevGroupStyle = prevStyle.get(gid) as { width?: number; height?: number } | undefined;
        return {
          id: gid,
          type: "band" as const,
          position: prevPos.get(gid) ?? { x: 0, y: 0 },
          ...(prevMeasured.get(gid) ? { measured: prevMeasured.get(gid) } : {}),
          style: {
            width: prevGroupStyle?.width ?? 240,
            height: prevGroupStyle?.height ?? 120,
          },
          data: {
            label: g.label,
            index: g.index,
            highlight: g.highlight,
            depth: g.depth ?? 0,
            // 外側の帯の id（bandOfNode が読む。fit と自動配置の入れ子に使う）
            parentBand: g.parent ? groupNodeId(g.parent.id) : null,
            ...((g.openRef || g.collapseRef) && onOpenNoteRef
              ? {
                  ...(g.openRef
                    ? { openRef: g.openRef, openLabel: noteRefOpenLabel ?? t("planFlow.openNote") }
                    : {}),
                  ...(g.collapseRef
                    ? { collapseRef: g.collapseRef, collapseLabel: t("lineageFlow.collapseInline") }
                    : {}),
                  onOpenRef: (ref: FlowNoteRef) => {
                    const step = stepForGroup(g.id);
                    if (step) onOpenNoteRef(ref, step);
                  },
                }
              : {}),
          },
          selectable: false,
          draggable: false,
          connectable: false,
          zIndex: -1,
        };
      });

      const stepNodes: Node[] = graph.steps.map((s) => ({
        id: s.id,
        type: "step" as const,
        position: ownGet(saved, s.id) ?? prevPos.get(s.id) ?? { x: 0, y: 0 },
        ...(prevMeasured.get(s.id) ? { measured: prevMeasured.get(s.id) } : {}),
        data: {
          activity: s,
          onRename: s.externalOrigin || s.noteRef ? undefined : onRenameActivity,
          onDelete: s.externalOrigin || s.noteRef ? undefined : onDeleteActivity,
          onJump: s.externalOrigin || s.noteRef ? undefined : onJumpToBlock,
          onOpenExternalNote,
          onOpenNoteRef,
          noteRefAction,
          noteRefOpenLabel,
          getContentCount: s.externalOrigin || s.noteRef ? undefined : getStepContentCount,
          distinguishers: distinguishers.get(s.id),
          showParams,
          connectNoteRefs,
          // ステップのメモ（stepMemos を渡した画面の、自ノートのステップだけ。件数 0 でも口は渡す）。
          // forNoteRef の画面（計画ノートの工程グラフ）は逆に、工程ノート（noteRef）のカードだけ
          memo:
            stepMemosRef.current &&
            !s.externalOrigin &&
            (stepMemosRef.current.forNoteRef ? !!s.noteRef : !s.noteRef)
              ? {
                  count: stepMemosRef.current.count(s.id),
                  canWrite: stepMemosRef.current.canWrite,
                  ...(stepMemosRef.current.forNoteRef ? { operation: true } : {}),
                  onOpen: (anchor: Rect) => stepMemosRef.current?.onOpen(s.id, anchor),
                }
              : undefined,
        },
        draggable: nodesAreDraggable,
        selected: s.id === selectedIdRef.current,
      }));
      const entityNodes: Node[] = graph.entities.map((e) => ({
        id: e.id,
        type: "entity" as const,
        position: ownGet(saved, e.id) ?? prevPos.get(e.id) ?? { x: 0, y: 0 },
        ...(prevMeasured.get(e.id) ? { measured: prevMeasured.get(e.id) } : {}),
        data: {
          entity: e,
          onRenameEntity,
          onRemoveEntity,
          onRenameTableRow,
          onRemoveTableRow,
          onOpenExternalNote,
          showParams,
        },
        draggable: nodesAreDraggable,
        selected: e.id === selectedIdRef.current,
      }));
      // 帯は中の工程ノードを囲む矩形。並べ直しを待つ間も、保存済み・直前の座標に合わせておく
      return fitBandsToMembers([...groupNodes, ...stepNodes, ...entityNodes], bandOfNode);
    });
    setEdges(
      graph.edges.map((e): FlowRfEdge => {
        // derived は linkType で色分けが変わるため、他の kind と違い静的な
        // EDGE_STYLES を引かず、その場で色・ラベルを組み立てる
        const derived = e.kind === "derived" ? derivedEdgeVisual(e.linkType) : null;
        // 工程フロー（plan-flow.ts）専用: used エッジは予定（入力元列）との突き合わせで
        // 「計画どおり」「計画外」の色分けが乗ることがある（plan 未設定なら従来どおり）。
        // 予定 / 計画どおり / 計画外 は色と線の形だけで示し、文字は出さない（凡例で読む）。
        // 線の上の文字は利用者が付けた線の名前（userLabel）だけにする
        const planVisual =
          e.kind === "used" && e.plan === "asPlanned"
            ? { color: PLAN_AS_PLANNED_COLOR }
            : e.kind === "used" && e.plan === "unplanned"
              ? { color: PLAN_UNPLANNED_COLOR }
              : null;
        const userLabelColor =
          planVisual?.color ?? (e.kind === "planned" ? PLANNED_COLOR : e.kind === "used" ? MATERIAL_GREEN : ACTIVITY_BLUE);
        // 工程フロー（plan-flow.ts）の cross-note 参照が解決できなかった used エッジ。
        // 種別ごとの色分けより優先して、点線 + 薄い色 + ラベルで「切れている」ことを示す
        const rfEdge: FlowRfEdge = {
          id: e.id,
          source: e.source,
          target: e.target,
          ...(e.broken
            ? {
                style: { stroke: BROKEN_COLOR, strokeWidth: 1.5, strokeDasharray: "4 3", opacity: 0.7 },
                markerEnd: { type: MarkerType.ArrowClosed, color: BROKEN_COLOR, width: 16, height: 16 },
              }
            : planVisual
              ? {
                  style: { stroke: planVisual.color, strokeWidth: 2 },
                  markerEnd: { type: MarkerType.ArrowClosed, color: planVisual.color, width: 16, height: 16 },
                }
              : derived
                ? {
                    style: { stroke: derived.color, strokeWidth: 1.5 },
                    markerEnd: { type: MarkerType.ArrowClosed, color: derived.color, width: 16, height: 16 },
                  }
                : EDGE_STYLES[e.kind]),
          ...(e.broken
            ? {
                label: t("planFlow.brokenRef"),
                labelStyle: { fontSize: 9, fill: BROKEN_COLOR, fontWeight: 700 },
                labelBgStyle: { fill: "var(--color-background)", fillOpacity: 0.9 },
              }
            : e.userLabel
              ? {
                  label: e.userLabel,
                  labelStyle: { fontSize: 11, fill: userLabelColor, fontWeight: 700 },
                  labelBgStyle: { fill: "var(--color-background)", fillOpacity: 0.9 },
                  labelBgPadding: [4, 2] as [number, number],
                  labelBgBorderRadius: 4,
                }
              : planVisual || e.kind === "planned"
                ? {}
                : e.kind === "orderOnly"
                  ? {
                      label: t("activityGraph.orderOnly"),
                      labelStyle: { fontSize: 9, fill: ACTIVITY_BLUE, fontWeight: 700 },
                      labelBgStyle: { fill: "var(--color-background)", fillOpacity: 0.9 },
                    }
                  : e.kind === "external"
                    ? {
                        label: t("activityGraph.externalProcess"),
                        labelStyle: { fontSize: 9, fill: OUTPUT_TERRACOTTA, fontWeight: 700 },
                        labelBgStyle: { fill: "var(--color-background)", fillOpacity: 0.9 },
                      }
                    : derived
                      ? {
                          label: derived.label,
                          labelStyle: { fontSize: 9, fill: derived.color, fontWeight: 700 },
                          labelBgStyle: { fill: "var(--color-background)", fillOpacity: 0.9 },
                        }
                      : {}),
          // planned（予定の線）は表の 1 セルを書き戻すだけで消せるので、削除口が
          // 渡されていれば常に deletable。orderOnly は裏の informed_by の有無で editor が決める
          data: {
            kind: e.kind,
            deletable: e.kind === "planned" ? !!onRemovePlannedEdge : (e.deletable ?? false),
            ...(e.pair ? { pair: e.pair } : {}),
            ...(e.userLabel ? { userLabel: e.userLabel } : {}),
          },
        };
        // 線のメモ（edgeMemos を渡した画面だけ）。付け先のある線に付け先と件数を持たせ、
        // メモのある線は印つきの種類（memo）にする。渡さない画面の線は従来のまま（同じ参照）
        return withEdgeMemo(rfEdge, e, edgeMemosRef.current, MEMO_EDGE_TYPE, () => {
          // 印を押したら、開いている線のメニューは閉じる（小窓と重ねない）
          setEdgeMenu(null);
          return popoverActionsFor({
            kind: e.kind,
            deletable: !!rfEdge.data?.deletable,
            pair: e.pair,
            userLabel: e.userLabel,
            source: e.source,
            target: e.target,
            ends: edgeMemosRef.current?.target(e) ?? null,
          });
        });
      }),
    );
    // 保存済みの配置が 1 つでもあるなら ELK は流さない（手で整えた並びを保つ）。
    // 保存に無い新しいノードだけ、既存の並びの下に仮置きして気づけるようにする。
    // 帯があっても同じ（工程ノードは絶対座標で持ち、帯は中のノードから決める）
    const savedNow = savedPositionsRef.current;
    const placedCount = savedNow
      ? [...graph.steps, ...graph.entities].filter((n) => ownGet(savedNow, n.id)!).length
      : 0;
    usingSavedLayoutRef.current = placedCount > 0;
    // 形が前回と同じなら、位置は prevPos で引き継がれている。新しく並べ直す
    // 理由は無いが、実測待ちで積んだままの要求は消さずに持ち越す
    // （この effect はコールバックの参照が変わっただけでも走る）
    const structureChanged = lastStructureRef.current !== structureKey;
    lastStructureRef.current = structureKey;
    if (structureChanged) layoutRetryRef.current = 0;
    // ドラッグで「自動配置を捨てた」印は、その時のレイアウトを守るためのもの。
    // 形が変わって保存した並びを使わないなら、新しい形は並べ直してよい。下ろさないと、
    // 新しいノードが (0,0) に置き去りになる（表を足したときに実機で再現）
    if (structureChanged && !usingSavedLayoutRef.current) {
      layoutAbandonedRef.current = false;
    }
    needsLayoutRef.current = nextLayoutRequest({
      pending: needsLayoutRef.current,
      usingSavedLayout: usingSavedLayoutRef.current && !!savedNow,
      structureChanged,
    });
    if (usingSavedLayoutRef.current && savedNow) {
      // 帯は保存しない（中のノードから決める）ので、仮置きの対象からも外す
      setNodes((nds: Node[]) => {
        const bands = nds.filter((n) => n.type === "band");
        const others = seedUnplacedFlowNodes(
          nds.filter((n) => n.type !== "band"),
          savedNow,
        );
        return fitBandsToMembers([...bands, ...others], bandOfNode);
      });
    } else if (needsLayoutRef.current) {
      // 既存ノードの position 更新だけで dimensions change が来ないケースに備えて、
      // 次フレームで「全ノード実測済みなら即レイアウト」も試す
      requestAnimationFrame(() => tryLayout());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    renderKey,
    edgeMemoSig,
    stepMemoSig,
    onRenameActivity,
    onDeleteActivity,
    onJumpToBlock,
    onOpenExternalNote,
    onOpenNoteRef,
    noteRefAction,
    noteRefOpenLabel,
    getStepContentCount,
    onRenameEntity,
    onRemoveEntity,
    onRenameTableRow,
    onRemoveTableRow,
    showParams,
    connectNoteRefs,
    setNodes,
    setEdges,
    // 保存済み配置の読み込み完了とリセットで組み直す。savedPositions / saveLayout
    // 自体は ref 経由で読む（依存に入れるとドラッグ → 保存 → 再構築のループになる）
    layoutReady,
    layoutResetSeq,
    layoutScope,
  ]);

  // ── 全ノードの実測サイズが揃った時点で ELK レイアウト ──
  // 実行中フラグ。ELK は非同期なので、完了前に graph が変わったときは
  // 完了後にもう一周して「最後の要求が必ず勝つ」ようにする
  const layoutRunningRef = useRef(false);
  // tryLayout は自分自身を次フレームに予約する。useCallback の中から直接
  // 自分を参照すると依存が循環するので、ref 経由で最新の実体を呼ぶ
  const tryLayoutRef = useRef<() => void>(() => {});
  const tryLayout = useCallback(() => {
    if (!needsLayoutRef.current || layoutRunningRef.current) return;
    const current = getNodes();
    // store が最新の graph をまだ反映していない間は消費しない。
    // ここで走らせると「古い一覧は全部測定済み」で ELK が確定してしまい、
    // 直後にマウントされる新ノードが (0,0) に置き去りになる（実バグ）
    const g = graphRef.current;
    const expected = new Set<string>([
      ...g.steps.map((s) => s.id),
      ...g.entities.map((e) => e.id),
      ...groupNodeIdsOf(g),
    ]);
    if (
      current.length === 0 ||
      current.length !== expected.size ||
      // 実測幅 0（非表示のコンテナ等）は「まだ測れていない」と同じ扱い
      !current.every((n) => expected.has(n.id) && n.measured?.width)
    ) {
      // 実測が揃うのを dimensions change だけに頼らない。ノードが隠れている・
      // React Flow が変化を出さない経路でも、上限つきで次フレームに試し直す
      if (layoutRetryRef.current < LAYOUT_RETRY_FRAMES && layoutRetryRafRef.current === null) {
        layoutRetryRef.current += 1;
        layoutRetryRafRef.current = requestAnimationFrame(() => {
          layoutRetryRafRef.current = null;
          tryLayoutRef.current();
        });
      }
      return;
    }
    layoutRunningRef.current = true;
    // 帯ノードは parentId 無し・width/height を渡さない（ELK が子から決める）。
    // 帯の子は parentId を渡し、compound layout の対象にする（React Flow 側では
    // 親子にしない。結果の相対座標は下で絶対座標に直す）
    const sized: ElkLayoutNode[] = current.map((n) => {
      const band = bandOfNode(n);
      // 帯ノードは width/height を渡さない（ELK が子から決める）。外側の帯があればその子にする
      if (n.type === "band") return { id: n.id, ...(band ? { parentId: band } : {}) };
      return {
        id: n.id,
        width: n.measured?.width ?? 180,
        height: n.measured?.height ?? 48,
        ...(band ? { parentId: band } : {}),
      };
    });
    const bandById = new Map(sized.map((n) => [n.id, n.parentId ?? null]));
    // ELK は非同期。完了までに graph の中身（ノード id の集合）が変わっていたら、
    // その結果は古い id の座標でしかなく、今のノードには当たらない。適用も
    // 「要求を消す」こともせず、finally で並べ直しに回す。
    // 実例: 計画ノートの工程フローは、表のメタ情報（noteLinks）が復元される前は
    // "row:<表>:<行>"、復元後は "note:<id>" の id になる。その切り替わりの最中に
    // 古い ELK が完了すると、座標は当たらないのに needsLayout だけ下りて、以後
    // 誰も並べ直さず、ノードが (0,0) や非表示のまま固定された
    const idsOf = (ids: string[]) => [...ids].sort().join("\n");
    const startedIds = idsOf(sized.map((n) => n.id));
    void layoutStepFlow(
      sized,
      g.edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
    ).then((relative) => {
      const positions = toAbsoluteLayout(relative, (id) => bandById.get(id) ?? null);
      // ドラッグが始まっていたら、この結果はもう古い
      if (layoutAbandonedRef.current) {
        needsLayoutRef.current = false;
        return;
      }
      const latest = graphRef.current;
      const latestIds = idsOf([
        ...latest.steps.map((n) => n.id),
        ...latest.entities.map((n) => n.id),
        ...groupNodeIdsOf(latest),
      ]);
      if (latestIds !== startedIds) {
        // 古い結果。要求は残したまま（finally が最新の graph で並べ直す）
        needsLayoutRef.current = true;
        return;
      }
      // 適用できたときだけ要求を消す。ELK が失敗した場合（下の catch）は
      // 要求を残し、次の変化・整列ボタンで再試行できるようにする。
      // 以前はレイアウト開始前に消していたため、一度失敗すると誰も再実行せず
      // ノードが (0,0) や旧位置に置き去りのまま「グラフが消えた」状態に固定された
      needsLayoutRef.current = false;
      setNodes((nds: Node[]) =>
        nds.map((n: Node) => {
          const pos = positions.get(n.id);
          if (!pos) return n;
          if (n.type === "band") {
            // 帯: 位置に加えて ELK が子から決めた width/height も反映する
            return {
              ...n,
              position: { x: pos.x, y: pos.y },
              style: { ...(n.style ?? {}), width: pos.width, height: pos.height },
            };
          }
          // 帯の子も toAbsoluteLayout で絶対座標に直してある
          return { ...n, position: { x: pos.x, y: pos.y } };
        }),
      );
      requestAnimationFrame(() => {
        // duration を残すと、アニメーションが後から viewport を動かして
        // 下の先頭寄せを上書きする（実機で再現）。プレビューは即座に決める
        void fitView({
          // 右上のボタン群（Panel）にノードが被らないよう、editor は上の余白を広げる
          padding: stepFlowFitPadding(
            variant,
            storeApi.getState().height,
            hintClearanceRef.current,
            toolbarHeightRef.current,
          ),
          duration: variant === "preview" ? 0 : 200,
          maxZoom: 1,
          minZoom: fitMinZoom,
        }).then(
          () => {
            // 手順は上から下へ読むもの。収まりきらないときに中央合わせだと
            // 最初の工程が画面外へ出てしまうので、プレビューでは先頭に寄せる
            if (variant !== "preview") return;
            const top = Math.min(...getNodes().map((n) => n.position.y));
            if (!Number.isFinite(top)) return;
            const { x, zoom } = getViewport();
            setViewport({ x, y: -top * zoom + PREVIEW_TOP_PADDING, zoom });
          },
        );
      });
    }).catch((err) => {
      // ELK の失敗を握り潰さない。needsLayout は残っているので再試行可能
      console.warn("手順フローのレイアウトに失敗:", err);
    }).finally(() => {
      layoutRunningRef.current = false;
      // 実行中に graph が変わって新しい要求が積まれていたら、そのまま続けて並べ直す
      if (needsLayoutRef.current) requestAnimationFrame(() => tryLayout());
    });
  }, [getNodes, setNodes, fitView, getViewport, setViewport, variant]);
  tryLayoutRef.current = tryLayout;

  // 予約したままアンマウントされても後始末する
  useEffect(
    () => () => {
      if (layoutRetryRafRef.current !== null) cancelAnimationFrame(layoutRetryRafRef.current);
    },
    [],
  );

  // ノードが measure された（dimensions change が流れた）タイミングでレイアウトを試す
  const handleNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => {
      onNodesChange(changes);
      // 工程ノードが動いた・大きさが変わったら、帯をそれに合わせて囲み直す
      // （ドラッグ中も追従させる。変化が無ければ fitBandsToMembers は同じ配列を返す）
      if (
        (graphRef.current.steps.some((s) => !!s.group) || graphRef.current.entities.some((e) => !!e.group)) &&
        changes.some((c) => c.type === "position" || c.type === "dimensions")
      ) {
        setNodes((nds: Node[]) => fitBandsToMembers(nds, bandOfNode));
      }
      if (!changes.some((c) => c.type === "dimensions")) return;
      // 手動で整えた並びを使っている間は、カードの実寸が変わっても並べ直さない
      // （勝手に ELK が走ると手で整えた配置が消える。戻したいときは「整列」を押す）
      if (usingSavedLayoutRef.current) {
        relayoutAfterResizeRef.current = false;
        return;
      }
      if (relayoutAfterResizeRef.current) {
        relayoutAfterResizeRef.current = false;
        needsLayoutRef.current = true;
      }
      if (needsLayoutRef.current) {
        // 実測が新しく届いた = 前進した。見送り回数の持ち分を戻す
        layoutRetryRef.current = 0;
        requestAnimationFrame(() => tryLayout());
      }
    },
    [onNodesChange, tryLayout, setNodes],
  );

  // ── 接続（意味論はソース種別で分岐） ──
  const handleConnect = useCallback(
    (conn: { source: string | null; target: string | null }) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      const g = graphRef.current;
      const sourceEntity = g.entities.find((e) => e.id === conn.source);
      const targetStep = g.steps.find((s) => s.id === conn.target);
      if (!targetStep && onMergeEntities) {
        // 出力 → 同じ名前の入力: 同じ物としてまとめる
        const merge = judgeEntityMerge(g, conn.source, conn.target);
        if (merge.ok) {
          const res = onMergeEntities(merge.producer, merge.consumers);
          if (res && res.error) showConnectError(res.error);
        }
        return;
      }
      if (!targetStep || targetStep.externalOrigin) return;
      if (targetStep.noteRef) {
        // 予定の線: connectNoteRefs が有効な工程フローでだけ引ける。
        // アウトプットのポートから引いたときは、その出力を出した工程からの線として
        // 扱う（実行の線はアウトプット起点で描かれるので、掴める所を揃える）。
        // 予定はノート（工程）の粒度なので、どの出力だったかは持たない
        if (!connectNoteRefs) return;
        const source = plannedSourceId(g.edges, conn.source, sourceEntity);
        if (!source || source === conn.target) return;
        if (!isEditableStep(g, source, true)) return;
        const res = onConnectSteps?.(source, conn.target);
        if (res && res.error) showConnectError(res.error);
        return;
      }
      if (sourceEntity) {
        // Entity → step: その Entity を対象手順の入力にする（本文に同名 span 合成）
        onConnectEntityToStep?.(sourceEntity.id, conn.target);
        return;
      }
      if (isEditableStep(g, conn.source)) {
        // step → step: 順序のみの依存（informed_by）
        const res = onConnectSteps?.(conn.source, conn.target);
        if (res && res.error) showConnectError(res.error);
      }
    },
    [onConnectSteps, onConnectEntityToStep, onMergeEntities, connectNoteRefs, showConnectError],
  );

  const isValidConnection: IsValidConnection<FlowRfEdge> = useCallback(
    (conn) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return false;
      const g = graphRef.current;
      // 受け側は step。entity が受けるのは「出力 → 同じ名前の入力」だけ
      // （それ以外の entity への接続 = 生成関係はドキュメント側で書く）
      const targetStep = g.steps.find((s) => s.id === conn.target);
      if (!targetStep && onMergeEntities) return judgeEntityMerge(g, conn.source, conn.target).ok;
      if (!targetStep || targetStep.externalOrigin) return false;
      const sourceEntity = g.entities.find((e) => e.id === conn.source);
      const sourceIsEntity = !!sourceEntity;
      // 既に同じ線があるかは「読み替えたあとの始点」で見る。アウトプット起点のまま
      // 数えると、同じ工程どうしの予定を 2 本目として通してしまう
      let effectiveSource = conn.source;
      if (targetStep.noteRef) {
        // 予定の線。アウトプット起点は生成元の工程に読み替えて判定する（handleConnect と同じ規則）
        if (!connectNoteRefs) return false;
        const source = plannedSourceId(g.edges, conn.source, sourceEntity);
        if (!source || source === conn.target) return false;
        if (!isEditableStep(g, source, true)) return false;
        effectiveSource = source;
      } else if (!sourceIsEntity && !isEditableStep(g, conn.source)) {
        return false;
      }
      return !edges.some((e) => e.source === effectiveSource && e.target === conn.target);
    },
    [edges, connectNoteRefs, onMergeEntities],
  );

  // 線を離したとき。ポートに届いて成立した接続は onConnect が処理済みなので、ここで扱うのは
  //   - ノードの本体に落とした: つなげる相手ならつなぐ（小さなポートを狙わせない）。
  //     つなげない相手なら何も作らず、物どうしのときだけ理由を知らせる
  //   - 何もない場所に落とした: その Entity を入力に持つ新しい手順を作る（n8n 的な
  //     「線を引き出して次を生やす」操作で、+ 手順を追加より発見しやすい）
  // ノードの上に落としたのに手順が生まれると、本文に意図しない手順が増える（実バグ）
  const handleConnectEnd = useCallback(
    (
      event: MouseEvent | TouchEvent,
      connectionState: {
        isValid: boolean | null;
        fromNode?: { id: string } | null;
        toNode?: { id: string } | null;
        fromHandle?: { type?: string } | null;
      },
    ) => {
      if (connectionState.isValid) return;
      const fromId = connectionState.fromNode?.id;
      if (!fromId) return;
      const g = graphRef.current;
      const isGraphNode = (id: string | null | undefined): id is string =>
        !!id && (g.steps.some((s) => s.id === id) || g.entities.some((e) => e.id === id));
      // 帯（group）は手順の入れ物なので「何もない場所」と同じに扱う
      let droppedOn: string | null = isGraphNode(connectionState.toNode?.id) ? connectionState.toNode!.id : null;
      if (!droppedOn) {
        const point = "changedTouches" in event ? event.changedTouches[0] : event;
        if (point) {
          let el = document.elementFromPoint(point.clientX, point.clientY)?.closest(".react-flow__node") ?? null;
          while (el && !isGraphNode(el.getAttribute("data-id"))) {
            el = el.parentElement?.closest(".react-flow__node") ?? null;
          }
          droppedOn = el?.getAttribute("data-id") ?? null;
        }
      }
      if (droppedOn) {
        if (droppedOn === fromId || connectionState.fromHandle?.type === "target") return;
        const conn = { source: fromId, target: droppedOn, sourceHandle: null, targetHandle: null };
        if (isValidConnection(conn)) {
          handleConnect(conn);
          return;
        }
        if (onMergeEntities) {
          const merge = judgeEntityMerge(g, fromId, droppedOn);
          if (!merge.ok && merge.reason !== "not-entities") {
            showConnectError(
              t(
                merge.reason === "name-mismatch"
                  ? "activityGraph.mergeNameMismatch"
                  : merge.reason === "attr-conflict"
                    ? "activityGraph.mergeAttrConflict"
                    : "activityGraph.mergeNotPossible",
              ),
            );
          }
        }
        return;
      }
      if (!g.entities.some((e) => e.id === fromId)) return;
      onCreateStepFromEntity?.(fromId);
    },
    [onCreateStepFromEntity, onMergeEntities, isValidConnection, handleConnect, showConnectError],
  );

  // 「ノードを選ぶと…」の帯も、右下の丸によけてもらう
  const hintStripDockAvoidRef = useDockAvoid();

  // 選択中ノードを属性テーブルへ渡す（step / entity のどちらか）
  const selection: FlowSelection = selectedId
    ? (() => {
        const step = graph.steps.find((s) => s.id === selectedId);
        if (step && !step.externalOrigin) return { kind: "step" as const, step };
        const entity = graph.entities.find((e) => e.id === selectedId);
        return entity ? { kind: "entity" as const, entity } : null;
      })()
    : null;

  // 表が開くと枠が縮み、選んだ箱が隠れることがある。開いたときに 1 回だけ、箱と次の箱へ寄せる
  const cancelReveal = useRevealOnOpen(selection ? selectedId : null, (id) => {
    const rects = new Map<string, RevealRect>(
      getNodes().map((n) => [
        n.id,
        { ...n.position, width: n.measured?.width ?? 180, height: n.measured?.height ?? 48 },
      ]),
    );
    const target = rects.get(id);
    if (!target) return;
    const next = graphRef.current.edges
      .filter((e) => e.source === id)
      .flatMap((e) => rects.get(e.target) ?? []);
    const { width, height } = storeApi.getState();
    const moved = revealViewport({
      viewport: getViewport(),
      frame: { width, height },
      target,
      next,
      // 上のボタン群の下に潜るのも「見えない」に数える
      topClearance: toolbarHeightRef.current > 0 ? stepFlowToolbarClearance(toolbarHeightRef.current) : 0,
      bottomClearance: hintClearanceRef.current,
    });
    if (!moved) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    void setViewport(moved, { duration: still ? 0 : 200 });
  });

  // 仕切りのドラッグ。下配置は高さ、全画面（右横）は幅。位置は記憶し、
  // ダブルクリックで既定（高さ 45% / 幅 300px）に戻る
  const panelHeight = useResizableHeight({
    storageKey: "graphium-flowpanel-height",
    min: 140,
    max: 900,
    containerReserve: 180, // グラフ側に最低限残す高さ
  });
  const panelWidth = useResizableWidth({
    storageKey: "graphium-flowpanel-width",
    min: 240,
    max: 640,
    containerReserve: 420, // グラフ側に最低限残す幅
  });

  const attributeTable = (
    <FlowStepPanel
      selection={selection}
      data={getPanelFor?.(selection) ?? null}
      sections={panelSections}
      onSetCell={onSetCell}
      onRemoveCellImage={onRemoveCellImage}
      onRenameColumn={onRenameColumn}
      onAddColumn={onAddColumn}
      onRemoveColumn={onRemoveColumn}
      onAddRow={onAddRow}
      onCreateSectionTable={onCreateSectionTable}
      onMoveEntityToTable={onMoveEntityToTable}
      onMoveParamToTable={onMoveParamToTable}
      onAddSharedRow={onAddEntity}
      onRenameEntity={onRenameEntity}
      onRemoveEntity={onRemoveEntity}
      onOpenExternalNote={onOpenExternalNote}
    />
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: tableLayout === "side" ? "row" : "column",
        gap: 8,
        width: "100%",
        height: "100%",
        minHeight: 0,
      }}
    >
    <div ref={wrapperRef} style={{ position: "relative", flex: 1, minWidth: 0, minHeight: 0 }}>
      <GraphSelectionHint
        // エッジ 0 のときは同じ場所につなぎ方が出るので、そちらを先に出す
        show={selectionHintShown}
        hintRef={setBottomHintEl}
      />
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={memoEdgeTypes}
        onNodesChange={handleNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={handleConnect}
        onConnectEnd={onCreateStepFromEntity || onMergeEntities ? (handleConnectEnd as any) : undefined}
        isValidConnection={isValidConnection}
        onEdgeClick={(e: React.MouseEvent, edge: FlowRfEdge) => {
          const memos = edgeMemosRef.current;
          const decision = decideEdgeMenu({
            kind: edge.data?.kind,
            deletable: !!edge.data?.deletable,
            canRemoveOrder: !!onRemoveOrderEdge,
            canRemovePlanned: !!onRemovePlannedEdge,
            pair: onSetEdgeLabel && edge.data?.pair ? edge.data.pair : null,
            memo:
              memos && edge.data?.memoTarget
                ? { target: edge.data.memoTarget, count: edge.data.memoCount ?? 0, canWrite: memos.canWrite }
                : null,
          });
          const input = edge.data?.kind === "used" ? (getInputEdgeAction?.(edge.source, edge.target) ?? null) : null;
          if (!decision && !input) return;
          if (decision?.mode === "popover" && decision.memo && memos) {
            // 付け先のある線は、メニューを出さずにメモの小窓を直接開く（押した位置が起点）。
            // 名前・削除は小窓の見出しの操作になる
            setEdgeMenu(null);
            memos.onOpen(
              decision.memo.target,
              pointToRect(e.clientX, e.clientY),
              popoverActionsFor({
                kind: edge.data?.kind,
                deletable: !!edge.data?.deletable,
                pair: edge.data?.pair,
                userLabel: edge.data?.userLabel,
                source: edge.source,
                target: edge.target,
                ends: decision.memo.target,
              }),
            );
            return;
          }
          const rect = wrapperRef.current?.getBoundingClientRect();
          if (!rect) return;
          // メニューを開くときは、開いているメモの小窓を閉じる（重ねない）
          memos?.close?.();
          setEdgeMenu({
            source: edge.source,
            target: edge.target,
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
            remove: decision?.remove ?? null,
            pair: decision?.pair ?? null,
            userLabel: edge.data?.userLabel ?? "",
            input,
          });
        }}
        onSelectionChange={({ nodes: sel }) => {
          // 再生成の谷間で一瞬 [] が来ることがある。まだグラフに残っている
          // 選択は維持し、ユーザーが本当に外したときだけ null にする
          const next = sel[0]?.id ?? null;
          if (next) {
            setSelectedId(next);
            return;
          }
          const prev = selectedIdRef.current;
          const stillThere =
            prev &&
            (graphRef.current.steps.some((x) => x.id === prev) ||
              graphRef.current.entities.some((x) => x.id === prev));
          if (!stillThere) setSelectedId(null);
        }}
        onPaneClick={() => setEdgeMenu(null)}
        onMove={() => setEdgeMenu(null)}
        // 利用者が図を動かしたら、寄せるのをやめる（プログラムからの移動は event が無い）
        onMoveStart={(event) => event && cancelReveal()}
        // ドラッグが終わったら、その時点の全ノード座標を保存する。複数選択して
        // まとめて動かした場合も、動いた分がまとめて 1 回の保存になる
        // DragStart ではなく Drag（実際に動いた）で判定する。DragStart は
        // 選択目的の単なるクリックでも発火するので、それで自動レイアウトを
        // 捨てると手順を足しても並べ直されなくなる
        onNodeDrag={() => {
          layoutAbandonedRef.current = true;
          needsLayoutRef.current = false;
          beginDrag();
        }}
        // 選択グループの矩形を掴んで動かしたとき（onNodeDragStop は発火しない）
        onSelectionDragStart={() => {
          layoutAbandonedRef.current = true;
          needsLayoutRef.current = false;
          beginDrag();
        }}
        onSelectionDragStop={() => {
          if (!layoutScope) {
            endDrag();
            return;
          }
          // 帯は保存しない（中の工程ノードの位置から毎回決める）
          const positions: Record<string, { x: number; y: number }> = {};
          for (const n of getNodes()) {
            if (n.type !== "band") ownSet(positions, n.id, { x: n.position.x, y: n.position.y });
          }
          usingSavedLayoutRef.current = true;
          saveLayoutRef.current(positions, true);
          endDrag();
        }}
        onNodeDragStop={(_e, _node, dragged) => {
          if (!layoutScope) {
            endDrag();
            return;
          }
          const positions: Record<string, { x: number; y: number }> = {};
          for (const n of getNodes()) {
            if (n.type !== "band") ownSet(positions, n.id, { x: n.position.x, y: n.position.y });
          }
          usingSavedLayoutRef.current = true;
          // 掴んだノード以外も動いていれば、範囲選択を使えた人
          saveLayoutRef.current(positions, (dragged?.length ?? 1) > 1);
          // 保存の後で、待たせていた作り直しを許可する（順序が逆だと
          // 保存されていない座標で組み直してしまう）
          endDrag();
        }}
        nodesDraggable={!!layoutScope}
        deleteKeyCode={null}
        minZoom={0.2}
        maxZoom={4}
        fitView
        fitViewOptions={{
          padding: stepFlowFitPadding(variant, frameHeight, hintClearance, toolbarHeight),
          maxZoom: 1,
          minZoom: fitMinZoom,
        }}
        style={{ background: "var(--color-background)", borderRadius: 8 }}
      >
        <Background color="var(--color-border)" gap={22} size={1.5} />

        <Panel position="top-right">
          {/* 細いパネルではボタン単位で折り返す（高さは toolbarHeight として fit の上余白に反映） */}
          <div ref={setToolbarEl} style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 }}>
            {/* レイアウトの手動やり直し。自動レイアウトが原則だが、崩れたときの逃げ道 */}
            <button
              onClick={() => {
                // 手で整えた並びがあれば手放して、自動配置に戻す
                if (hasSavedLayout) resetLayout();
                usingSavedLayoutRef.current = false;
                layoutAbandonedRef.current = false;
                // 形が変わっていなくても、押されたら並べ直す
                lastStructureRef.current = null;
                needsLayoutRef.current = true;
                layoutRetryRef.current = 0;
                requestAnimationFrame(() => tryLayout());
              }}
              data-tooltip={hasSavedLayout ? t("graph.layout.resetHint") : undefined}
              style={toolbarBtnStyle("var(--color-text-tertiary)")}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-surface-hover)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "var(--color-card)")}
            >
              <LayoutGrid size={13} /> {t("activityGraph.relayout")}
            </button>
            {/* パラメータの展開。カードの実寸が変わるので、切り替えたら並べ直す */}
            {toolbar === "full" && (
            <button
              onClick={() => {
                const next = !showParamsRef.current;
                showParamsRef.current = next;
                setShowParams(next);
                try {
                  localStorage.setItem(SHOW_PARAMS_KEY, next ? "1" : "0");
                } catch {
                  // プライベートモード等で書けなくても表示は切り替える
                }
                needsLayoutRef.current = true;
                relayoutAfterResizeRef.current = true;
                layoutRetryRef.current = 0;
              }}
              aria-pressed={showParams}
              style={{
                ...toolbarBtnStyle(showParams ? ACTIVITY_BLUE : "var(--color-text-tertiary)"),
                background: showParams ? "var(--color-surface-hover)" : "var(--color-card)",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-surface-hover)")}
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = showParams
                  ? "var(--color-surface-hover)"
                  : "var(--color-card)")
              }
            >
              <SlidersHorizontal size={13} /> {t("activityGraph.toggleParams")}
            </button>
            )}
            {onAddActivity && (
              <button
                onClick={onAddActivity}
                style={toolbarBtnStyle(ACTIVITY_BLUE)}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-surface-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "var(--color-card)")}
              >
                <Plus size={13} /> {addActivityLabel ?? t("activityGraph.addStep")}
              </button>
            )}
          </div>
        </Panel>

        {/* 予定 / 計画どおり / 計画外 の凡例。線の上に文字を出さない分、ここで読めるようにする。
            出ている種類だけ並べる */}
        {variant !== "preview" && planLegendItems.length > 0 && (
          <Panel position="bottom-left">
            <div
              data-testid="plan-edge-legend"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                padding: "4px 8px",
                fontSize: 11,
                color: "var(--color-text-secondary)",
                background: "var(--color-card)",
                border: "1px solid var(--color-border)",
                borderRadius: 6,
              }}
            >
              {planLegendItems.map((item) => (
                <span key={item.key} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <svg width="22" height="8" aria-hidden="true">
                    <line
                      x1="1"
                      y1="4"
                      x2="21"
                      y2="4"
                      stroke={item.color}
                      strokeWidth={2}
                      strokeDasharray={item.dashed ? "4 3" : undefined}
                    />
                  </svg>
                  {item.label}
                </span>
              ))}
            </div>
          </Panel>
        )}

        {connectWarn && (
          <Panel position="top-center">
            <div
              style={{
                background: "var(--color-error-bg)",
                color: DANGER,
                border: `1px solid ${DANGER}`,
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              {connectWarn.message}
            </div>
          </Panel>
        )}
      </ReactFlow>

      {/* 線のメニュー: 名前を付ける（工程の組を持つ線）・削除（orderOnly / planned）。
          メモの付け先がある線（edgeMemos を渡した画面）はメニューを出さず、メモの小窓の見出しに同じ操作を置く */}
      {edgeMenu && (
        <div
          ref={edgeMenuElRef}
          style={{
            position: "absolute",
            left: edgeMenu.x + (edgeMenuShift?.menu === edgeMenu ? edgeMenuShift.dx : 0),
            top: edgeMenu.y + (edgeMenuShift?.menu === edgeMenu ? edgeMenuShift.dy : 0),
            transform: "translate(-50%, -50%)",
            zIndex: 30,
            background: "var(--color-card)",
            border: "1px solid var(--color-border)",
            borderRadius: 8,
            boxShadow: "0 4px 14px rgba(0,0,0,0.12)",
            padding: 4,
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {edgeMenu.pair && onSetEdgeLabel && (
            edgeLabelDraft === null ? (
              <>
                <button
                  onClick={() => setEdgeLabelDraft(edgeMenu.userLabel)}
                  style={edgeMenuItemStyle("var(--color-text-secondary)")}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-surface-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <Tag size={14} /> {edgeMenu.userLabel ? t("planFlow.renameEdgeLabel") : t("planFlow.addEdgeLabel")}
                </button>
                {edgeMenu.userLabel && (
                  <button
                    onClick={() => {
                      const pair = edgeMenu.pair!;
                      onSetEdgeLabel(pair.from, pair.to, "");
                      setEdgeMenu(null);
                    }}
                    style={edgeMenuItemStyle("var(--color-text-secondary)")}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-surface-hover)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <Tag size={14} /> {t("planFlow.clearEdgeLabel")}
                  </button>
                )}
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const pair = edgeMenu.pair!;
                  onSetEdgeLabel(pair.from, pair.to, edgeLabelDraft);
                  setEdgeMenu(null);
                }}
                style={{ display: "flex", gap: 4, padding: 2 }}
              >
                <input
                  autoFocus
                  value={edgeLabelDraft}
                  onChange={(e) => setEdgeLabelDraft(e.target.value)}
                  {...ime.compositionHandlers}
                  onKeyDown={(e) => {
                    // 日本語入力の変換確定の Enter で保存しない（form の送信も止める）
                    if (e.key === "Enter" && ime.isImeKey(e)) {
                      e.preventDefault();
                      return;
                    }
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setEdgeMenu(null);
                    }
                  }}
                  list={edgeLabelListId}
                  placeholder={t("planFlow.edgeLabelPlaceholder")}
                  aria-label={t("planFlow.addEdgeLabel")}
                  maxLength={40}
                  style={{
                    width: 160,
                    fontSize: 12,
                    padding: "4px 6px",
                    border: "1px solid var(--color-border)",
                    borderRadius: 6,
                    background: "var(--color-background)",
                    color: "var(--color-text-primary)",
                  }}
                />
                <datalist id={edgeLabelListId}>
                  {(edgeLabelSuggestions ?? []).map((label) => (
                    <option key={label} value={label} />
                  ))}
                </datalist>
                <button
                  type="submit"
                  style={{ ...edgeMenuItemStyle(ACTIVITY_BLUE), border: "1px solid var(--color-border)" }}
                >
                  {t("planFlow.saveEdgeLabel")}
                </button>
              </form>
            )
          )}
          {edgeMenu.input && <InputEdgeMenuItem action={edgeMenu.input} onDone={() => setEdgeMenu(null)} />}
          {edgeMenu.remove && edgeLabelDraft === null && (
            <button
              onClick={() => {
                if (edgeMenu.remove === "planned") {
                  onRemovePlannedEdge?.(edgeMenu.source, edgeMenu.target);
                } else {
                  onRemoveOrderEdge?.(edgeMenu.source, edgeMenu.target);
                }
                setEdgeMenu(null);
              }}
              style={edgeMenuItemStyle(DANGER)}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--color-error-bg)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <Trash2 size={14} />{" "}
              {edgeMenu.remove === "planned" ? t("planFlow.removePlanned") : t("activityGraph.deleteStep")}
            </button>
          )}
        </div>
      )}

      {/* 空状態: まだ手順が無いノートの入口 */}
      {graph.steps.length === 0 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            pointerEvents: "none",
            textAlign: "center",
            padding: 16,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, color: "var(--color-foreground)" }}>
            {emptyTitle ?? t("activityGraph.emptyTitle")}
          </div>
          <div style={{ fontSize: 12, color: "var(--color-text-tertiary)" }}>
            {emptyHint ?? t("activityGraph.emptyHint")}
          </div>
        </div>
      )}

      {/* 使い方ヒント（エッジが 1 本でもあれば隠す）。接続できるフローはつなぎ方、
          接続できないフロー（工程フロー）は staticHint（線をどこで引くか）。出ている間は範囲選択の案内を出さない */}
      {connectHint && (
        <div
          ref={setBottomHintEl}
          style={{
            position: "absolute",
            bottom: GRAPH_HINT_BOTTOM,
            left: 0,
            right: 0,
            textAlign: "center",
            fontSize: 12,
            color: "var(--color-text-tertiary)",
            pointerEvents: "none",
          }}
        >
          {connectHint}
        </div>
      )}
    </div>

      {/* 属性テーブル（下 or 右）。ノードは名前だけに保ち、中身はここで編集する。
          仕切りはドラッグで動かせる（位置は記憶・ダブルクリックで既定）。
          下配置は未選択時にヒント 1 行へ畳み、グラフに全高を渡す */}
      {variant === "preview" ? null : tableLayout === "side" ? (
        <div
          style={{
            position: "relative",
            width: panelWidth.widthStyle ?? 300,
            flexShrink: 0,
            minHeight: 0,
          }}
        >
          <ResizeHandle
            handleProps={panelWidth.handleProps}
            isResizing={panelWidth.isResizing}
            label={t("flowTable.resizeHandle")}
            edge="left"
          />
          {attributeTable}
        </div>
      ) : selection ? (
        <div
          style={{
            position: "relative",
            height: panelHeight.heightStyle ?? "45%",
            minHeight: 140,
            flexShrink: 0,
          }}
        >
          <ResizeHandle
            handleProps={panelHeight.handleProps}
            isResizing={panelHeight.isResizing}
            label={t("flowTable.resizeHandle")}
            edge="top"
          />
          {attributeTable}
        </div>
      ) : (
        <div
          ref={hintStripDockAvoidRef}
          style={{
            flexShrink: 0,
            padding: "7px 10px",
            fontSize: 12,
            textAlign: "center",
            color: "var(--color-text-tertiary)",
            background: "var(--color-card)",
            border: "1px solid var(--color-border)",
            borderRadius: 8,
          }}
        >
          {t("flowTable.noSelection")}
        </div>
      )}
    </div>
  );
}

export function StepFlowView(props: StepFlowViewProps) {
  return (
    <ReactFlowProvider>
      <StepFlowCanvas {...props} />
    </ReactFlowProvider>
  );
}
