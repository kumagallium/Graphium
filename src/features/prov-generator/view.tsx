// ──────────────────────────────────────────────
// 手順グラフのパネル。
//
// 表示は React Flow のフロービュー 1 本（step カード + Entity ノード）。
// かつては cytoscape の「手順（全体）」と 2 タブだったが、フロービューが
// Entity もパラメータも描くようになり「ステップのみ」ではなくなったため統合した。
//
// provToCytoscapeElements は PDF 書き出し（features/pdf-export）が使うので残す。
// ──────────────────────────────────────────────

import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import cytoscape from "cytoscape";
import { ListOrdered, Workflow } from "lucide-react";
import type { ProvJsonLd, ProvJsonLdNode, ProvAttribute } from "./generator";
import { extractRelations } from "./generator";
import { ActivityGraphEditor } from "../network-graph/activity-graph-editor";
import { provDocToFlowGraph } from "../network-graph/activity-graph-adapter";
import { addCrossNoteOriginsToFlowGraph } from "../network-graph/cross-note-flow";
import {
  getLatestProcessIndex,
  subscribeLatestProcessIndex,
} from "../network-graph/process-index";
import { PlanFlowEditor } from "../network-graph/plan-flow-editor";
import { useLinkStore } from "../block-link/store";
import { t, getDisplayLabelName } from "../../i18n";
import { normalizeFaviconUrl } from "../asset-browser/media-index";
import { isLocalMediaRef } from "../asset-browser/local-media-ref";
import { THEME } from "./cy-graph";
import { graphNodeIconDataUri, provMediaIconKind } from "../network-graph/graph-node-icon";
import { cn } from "../../lib/utils";
import type { GraphiumIndex } from "../navigation/index-file";
import type { FlowGraphData } from "../network-graph/activity-graph-adapter";
import type { CaptureIndex, MemoSourceEdge } from "../mobile-capture";
import { ownGet } from "../../lib/own-table";


// 後方互換
type ProvDocument = ProvJsonLd;

// PlanFlowEditor の統計がまだ届いていないとき（マウント直後）用の空グラフ
const EMPTY_FLOW_GRAPH: FlowGraphData = { steps: [], entities: [], edges: [] };
// editorRef が渡されていない呼び出し元（プレビュー用途）向けの安定した空 ref
const EMPTY_EDITOR_REF: { current: any } = { current: null };

/**
 * ノードのサブタイプを判定（Entity を材料・ツール・結果に分離）
 */
function getNodeSubtype(node: ProvJsonLdNode): string {
  if (node["@type"] === "prov:Entity") {
    if (node["@id"].startsWith("param_")) return "parameter";
    if (node["@id"].startsWith("result_")) return "result";
    if (node["graphium:entityType"] === "tool") return "tool";
    return "entity"; // material またはサブタイプなし
  }
  return node["@type"];
}

/**
 * メディア URL → サムネイル URL を解決（ローカル参照のみ、それ以外は undefined）。
 *
 * - audio / file はサムネイルを持たない（呼び出し側がラベルにプレフィックスを付ける）
 * - 旧データに残る第三者 favicon サービスの URL は normalizeFaviconUrl でサイト自身の
 *   favicon に戻す。戻した先も http(s) なので結局ここは undefined を返すが、
 *   第三者 URL を下流に持ち越さないため先に潰しておく
 * - http(s) は取りに行かずサムネイルごと落とす。背景画像の無い素のノードになるのが
 *   正しい結果で、remote URL へフォールバックはしない
 *
 * 返した参照をブラウザが読める URL に直す処理はこのファイルには無い。画面の手順グラフは
 * React Flow に移り、ここが組み立てる elements を描くのは PDF 書き出し
 * （pdf-export/print-note.ts）のオフスクリーン Cytoscape だけになった。そこも解決を
 * 挟まないので、blob: / data: 以外のローカル参照（local-media:// など）は背景画像が
 * 出ないまま描かれる。いずれにせよ外へは出ない。
 */
function resolveThumbUrl(url: string, type?: string): string | undefined {
  if (type === "audio" || type === "file") return undefined;
  const safeUrl = normalizeFaviconUrl(url);
  return isLocalMediaRef(safeUrl) ? safeUrl : undefined;
}

/**
 * ProvJsonLd → Cytoscape elements 変換
 * Phase 3: 埋め込み関係からエッジを抽出
 *
 * ここが返す thumbnailUrl は resolveThumbUrl を通ったローカル参照だけで、http(s) の
 * URL は入らない。Cytoscape は background-image を「描画時」に読み込むので、elements を
 * cytoscape() に渡した時点で外部へのリクエストは確定する。判定は必ずこの関数の中で
 * 完結させること（描画側 — pdf-export/print-note.ts のオフスクリーン Cytoscape — は
 * elements を渡してから png を取るまでの間に URL を差し替えない）。
 */
export function provToCytoscapeElements(doc: ProvJsonLd): cytoscape.ElementDefinition[] {
  const elements: cytoscape.ElementDefinition[] = [];

  // 段階（stage）子 Activity は畳んで親カードに集約表示するため、
  // フロービュー / PDF 書き出しの Cytoscape グラフには描かない（親だけ描く）。
  const stageNodeIds = new Set(
    doc["@graph"].filter((n) => n["graphium:activityKind"] === "stage").map((n) => n["@id"]),
  );
  const nodeIdSet = new Set(
    doc["@graph"].filter((n) => !stageNodeIds.has(n["@id"])).map((n) => n["@id"]),
  );

  // 予約済み graphium: キー（ビュー表示対象外）
  const RESERVED_KEYS = new Set([
    "graphium:blockId", "graphium:attributes", "graphium:warnings", "graphium:entityType",
    "graphium:mediaType", "graphium:mediaUrl", "graphium:tableRowId",
    "graphium:partOf", "graphium:activityKind", "graphium:stageIndex",
    // Phase D-2: graphium:phase はメタ情報なのでノードとして描画しない
    "graphium:phase",
  ]);

  // サムネイルが無いメディア（音声 / 動画 / PDF / ファイル）は、種類アイコンをノード背景に置く
  // （ラベルは文字だけ）。色は THEME の補助色。data URI なので外部リクエストは発生しない。
  const mediaIconData = (mediaType: string | undefined): { iconUrl?: string } => {
    const kind = provMediaIconKind(mediaType);
    return kind ? { iconUrl: graphNodeIconDataUri(kind, THEME.mutedFg) } : {};
  };

  let attrNodeIdx = 0;
  let edgeIdx = 0;

  // ノード
  for (const node of doc["@graph"]) {
    if (stageNodeIds.has(node["@id"])) continue;
    const label = node["rdfs:label"];

    // メディア Entity の場合はサムネイル URL をノードデータに付与
    const mediaUrl = node["graphium:mediaUrl"] as string | undefined;
    const mediaType = node["graphium:mediaType"] as string | undefined;
    let thumbnailUrl: string | undefined;
    if (mediaUrl) {
      thumbnailUrl = resolveThumbUrl(mediaUrl, mediaType);
    }

    elements.push({
      data: {
        id: node["@id"],
        label,
        type: node["@type"],
        subtype: getNodeSubtype(node),
        ...(thumbnailUrl ? { thumbnailUrl } : mediaUrl ? mediaIconData(mediaType) : {}),
        ...(thumbnailUrl && mediaType ? { thumbnailMediaType: mediaType } : {}),
      },
    });

    // ── graphium: key-value プロパティ → ダイヤモンドノード ──
    for (const key of Object.keys(node)) {
      if (key.startsWith("graphium:") &&
          !RESERVED_KEYS.has(key) &&
          typeof ownGet<any>(node, key as `graphium:${string}`) === "string") {
        const shortKey = key.replace("graphium:", "");
        const value = ownGet<any>(node, key as `graphium:${string}`) as string;
        const attrId = `attr_${node["@id"]}_${attrNodeIdx++}`;

        // 値がローカルのメディア参照ならサムネイル、それ以外（http(s) URL や
        // ただの文字列）は値をテキストで見せる。
        // 旧実装は「拡張子が画像に見える文字列」を無条件でサムネイル化していたため、
        // 任意の第三者 URL がグラフを描くたびに取得されていた（ビーコンになり得る）。
        const attrThumbnailUrl = resolveThumbUrl(value);

        elements.push({
          data: {
            id: attrId,
            // サムネイルを出せない場合は値をテキストで見せる
            label: attrThumbnailUrl ? shortKey : `${shortKey}: ${value}`,
            type: "graphium:Attribute",
            subtype: "parameter",
            ...(attrThumbnailUrl ? { thumbnailUrl: attrThumbnailUrl } : {}),
          },
        });
        // エッジ: 親ノード → 属性ノード（フロー順方向）
        elements.push({
          data: {
            id: `edge-${edgeIdx++}`,
            source: node["@id"],
            target: attrId,
            label: "hasAttribute",
          },
        });
      }
    }

    // ── graphium:attributes 配列 → ダイヤモンドノード ──
    if (node["graphium:attributes"]) {
      for (const attr of node["graphium:attributes"] as ProvAttribute[]) {
        const attrId = `attr_${node["@id"]}_${attrNodeIdx++}`;

        // 属性にメディア URL がある場合はサムネイル表示
        const attrMediaUrl = attr["graphium:mediaUrl"];
        const attrMediaType = attr["graphium:mediaType"];
        let attrThumbUrl: string | undefined;
        const attrLabel = attr["rdfs:label"];
        if (attrMediaUrl) {
          attrThumbUrl = resolveThumbUrl(attrMediaUrl, attrMediaType);
        }

        elements.push({
          data: {
            id: attrId,
            label: attrLabel,
            ...(attrThumbUrl && attrMediaType ? { thumbnailMediaType: attrMediaType } : {}),
            type: "graphium:Attribute",
            subtype: "parameter",
            ...(attrThumbUrl ? { thumbnailUrl: attrThumbUrl } : attrMediaUrl ? mediaIconData(attrMediaType) : {}),
          },
        });
        elements.push({
          data: {
            id: `edge-${edgeIdx++}`,
            source: node["@id"],
            target: attrId,
            label: "hasAttribute",
          },
        });
      }
    }
  }

  // エッジ: 埋め込み PROV 関係から抽出
  const relations = extractRelations(doc);

  for (const rel of relations) {
    if (!nodeIdSet.has(rel.from) || !nodeIdSet.has(rel.to)) {
      continue;
    }

    const relLabel = rel["@type"].replace("prov:", "").replace("graphium:", "");

    // 全リレーションを反転（PROV来歴方向 → 実験フロー順方向）
    const source = rel.to;
    const target = rel.from;

    elements.push({
      data: {
        id: `edge-${edgeIdx++}`,
        source,
        target,
        label: relLabel,
      },
    });
  }

  return elements;
}


/**
 * PROVドキュメントの可視化パネル
 */
export function ProvGraphPanel({
  doc,
  noteId,
  editorRef,
  isPlan = false,
  index,
  captureIndex,
  onCreateEdgeMemo,
  onCreateStepMemo,
  onCreateMemoOnNote,
  onOpenMemo,
}: {
  doc: ProvJsonLd | null;
  /** 手動配置の保存スコープに使う、いま開いているノートの id */
  noteId?: string | null;
  /** メインエディタへの参照。フロービューのノード操作（追加・リネーム・削除）に使う */
  editorRef?: { current: any };
  /** 計画ノートか（isPlanNote の結果）。計画ノートだけサブタブ「作業手順 / 工程」を出す */
  isPlan?: boolean;
  index?: GraphiumIndex | null;
  /**
   * 線（つながり）のメモの一覧を引く元。noteId と一緒に渡すと、作業手順・工程の線にメモの印が付き、
   * 線を押したメニューに「メモ」が出る。渡さなければ線のメモは出ない
   */
  captureIndex?: CaptureIndex | null;
  /** 線にメモを書く（sourceNote / sourceEdge は呼び出し側が付ける）。無ければ小窓は読むだけ */
  onCreateEdgeMemo?: (text: string, edge: MemoSourceEdge) => MemoCreateResult;
  /** 作業手順のステップ（ブロック）にメモを書く（ブロックのメモと同じ保存）。無ければステップの小窓は読むだけ */
  onCreateStepMemo?: (text: string, block: { blockId: string; blockText: string }) => MemoCreateResult;
  /** 計画ノートの工程の箱に、その工程ノートへのメモを書く。無ければ工程の箱の小窓は読むだけ */
  onCreateMemoOnNote?: (text: string, note: { fileId: string; title?: string }) => MemoCreateResult;
  /** 小窓の一覧の項目を押したとき（メモのピークを開く） */
  onOpenMemo?: (memoId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [subTab, setSubTab] = useState<"workSteps" | "operations">("operations");
  // 「工程」タブの統計は PlanFlowEditor から onGraphChange で受け取る
  const [planFlowInfo, setPlanFlowInfo] = useState<{ graph: FlowGraphData; unresolvedPlanned?: number } | null>(null);

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [expanded]);

  // 統計はフロービューが実際に描くもの（step / Entity / エッジ）で数える。
  // パラメータはノードではなく各ノードの属性行なので数に含めない。
  // 別ノート参照の外部 step も描画される以上、数に含める（描画とカウントの
  // ソースを ActivityGraphEditor と同じ合成に揃える）
  const linkStore = useLinkStore();
  const processIndex = useSyncExternalStore(
    subscribeLatestProcessIndex,
    getLatestProcessIndex,
    getLatestProcessIndex,
  );
  const flow = useMemo(
    () => addCrossNoteOriginsToFlowGraph(provDocToFlowGraph(doc), linkStore.links, processIndex),
    [doc, linkStore.links, processIndex],
  );

  // 「工程」タブの統計は PlanFlowEditor から onGraphChange で受け取ったものを数える
  const showOperationsTab = isPlan && subTab === "operations";
  const activeGraph: FlowGraphData = showOperationsTab
    ? planFlowInfo?.graph ?? EMPTY_FLOW_GRAPH
    : flow;

  // 計画ノートだけ出すサブタブ行（graph-links-panel.tsx の「近傍 / 来歴」と同じ作り）
  const subTabRow = isPlan && (
    <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-border bg-muted/30">
      {(
        [
          { key: "workSteps" as const, icon: <ListOrdered size={14} />, label: t("panel.prov.workSteps"), count: flow.steps.length },
          { key: "operations" as const, icon: <Workflow size={14} />, label: t("panel.prov.operations"), count: planFlowInfo?.graph.steps.length ?? 0 },
        ]
      ).map((tab) => (
        <button
          key={tab.key}
          onClick={() => setSubTab(tab.key)}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer",
            subTab === tab.key
              ? "bg-background text-foreground shadow-sm font-medium"
              : "text-muted-foreground hover:text-foreground hover:bg-background/50"
          )}
        >
          {tab.icon}
          {tab.label}
          <span className="text-[10px] text-muted-foreground">{tab.count}</span>
        </button>
      ))}
    </div>
  );

  const legendBar = (
    <div style={legendBarStyle}>
      <LegendDot color={THEME.activity.bg} shape="circle" label={getDisplayLabelName("procedure")} />
      <LegendDot color={THEME.entity.bg} shape="square" label={getDisplayLabelName("material")} />
      <LegendDot color={THEME.tool.bg} shape="diamond" label={getDisplayLabelName("tool")} />
      <LegendDot color={THEME.result.bg} shape="square" label={getDisplayLabelName("output")} />

      {/* 統計・展開ボタンの塊。語の途中では割らず（項目ごとに nowrap）、収まらなければ塊ごと
          次の行へ落ちる。塊そのものがパネルの下限幅（内側 276px）より広くなり得る
          （計画ノートの「未着手の予定 N 件」＋統計＋ボタン）ので、塊の内側も項目単位で折り返せる
          ようにする。nowrap の塊のままだと、パネルの overflow: hidden の外へ切れる。 */}
      <span style={{ marginLeft: "auto", display: "flex", flexWrap: "wrap", justifyContent: "flex-end", columnGap: 8, rowGap: 2, alignItems: "center", maxWidth: "100%" }}>
        {showOperationsTab && (planFlowInfo?.unresolvedPlanned ?? 0) > 0 && (
          <span style={{ color: "var(--amber-ink)", whiteSpace: "nowrap" }} data-tooltip={t("planFlow.unresolvedPlannedHint")}>
            {t("planFlow.unresolvedPlanned", { n: String(planFlowInfo!.unresolvedPlanned) })}
          </span>
        )}
        <span style={{ color: "var(--color-text-tertiary)", whiteSpace: "nowrap" }}>
          {t("provPanel.graphStats", {
            nodes: String(activeGraph.steps.length + activeGraph.entities.length),
            relations: String(activeGraph.edges.length),
          })}
        </span>
        <button
          onClick={() => setExpanded(!expanded)}
          style={expandBtnStyle}
          data-tooltip={expanded ? t("common.close") : t("provPanel.expandView")}
          aria-label={expanded ? t("common.close") : t("provPanel.expandView")}
        >
          {expanded ? "✕" : "⤢"}
        </button>
      </span>
    </div>
  );

  const stepsBody = showOperationsTab ? (
    <PlanFlowEditor
      noteId={noteId ?? null}
      editorRef={editorRef ?? EMPTY_EDITOR_REF}
      docVersion={doc}
      index={index ?? null}
      onGraphChange={setPlanFlowInfo}
      captureIndex={captureIndex}
      onCreateEdgeMemo={onCreateEdgeMemo}
      onCreateMemoOnNote={onCreateMemoOnNote}
      onOpenMemo={onOpenMemo}
    />
  ) : (
    <ActivityGraphEditor
      doc={doc}
      editorRef={editorRef}
      noteId={noteId}
      addActivityLabel={isPlan ? t("planFlow.addWorkStep") : undefined}
      emptyHint={isPlan ? t("planFlow.workStepsEmptyHint") : undefined}
      captureIndex={captureIndex}
      onCreateEdgeMemo={onCreateEdgeMemo}
      onCreateStepMemo={onCreateStepMemo}
      onOpenMemo={onOpenMemo}
    />
  );

  const stepsBodyExpanded = showOperationsTab ? (
    <PlanFlowEditor
      noteId={noteId ?? null}
      editorRef={editorRef ?? EMPTY_EDITOR_REF}
      docVersion={doc}
      index={index ?? null}
      variant="editor"
      tableLayout="side"
      onGraphChange={setPlanFlowInfo}
      captureIndex={captureIndex}
      onCreateEdgeMemo={onCreateEdgeMemo}
      onCreateMemoOnNote={onCreateMemoOnNote}
      onOpenMemo={onOpenMemo}
    />
  ) : (
    <ActivityGraphEditor
      doc={doc}
      editorRef={editorRef}
      noteId={noteId}
      tableLayout="side"
      addActivityLabel={isPlan ? t("planFlow.addWorkStep") : undefined}
      emptyHint={isPlan ? t("planFlow.workStepsEmptyHint") : undefined}
      captureIndex={captureIndex}
      onCreateEdgeMemo={onCreateEdgeMemo}
      onCreateStepMemo={onCreateStepMemo}
      onOpenMemo={onOpenMemo}
    />
  );

  return (
    <>
      <div style={expanded ? panelStyleCollapsed : panelStyle}>
        {subTabRow}
        {legendBar}
        {/* 拡大中はモーダル側だけを描く（React Flow を二重に走らせない）。
            高さは画面いっぱい — 見るだけのプレビューだった頃は 620px で
            蓋をしていたが、書く場所になった今は余白を残す理由がない */}
        {!expanded && (
          // 高さは親の flex に任せる（パネルは flex column・高さ 100%）。以前は
          // calc(100vh - 122px) の固定引き算で、凡例が 2 行に折れると約 10px 足りず、下端の
          // 案内の枠が画面の下で切れた。中身は絶対配置で満たす: 親の高さが決まらない場所
          // （Storybook など）でも、下限 380px の枠の中で React Flow の高さ 100% が効く
          <div style={{ flex: "1 1 0", minHeight: 380, position: "relative" }}>
            <div style={{ position: "absolute", inset: 0 }}>{stepsBody}</div>
          </div>
        )}
      </div>

      {/* 拡大モーダル */}
      {expanded && createPortal(
        <div data-esc-layer style={modalOverlayStyle} onClick={() => setExpanded(false)}>
          <div style={modalContentStyle} onClick={(e) => e.stopPropagation()}>
            {subTabRow}
            {legendBar}
            <div style={{ height: window.innerHeight - 120 }}>
              {stepsBodyExpanded}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ── 凡例ドット ──

function LegendDot({ color, shape, label }: { color: string; shape: "circle" | "square" | "diamond"; label: string }) {
  const dotStyle: React.CSSProperties = {
    display: "inline-block",
    width: 10,
    height: 10,
    marginRight: 3,
    verticalAlign: "middle",
    background: color,
    ...(shape === "circle" ? { borderRadius: "50%" } : {}),
    ...(shape === "square" ? { borderRadius: 2 } : {}),
    ...(shape === "diamond" ? { borderRadius: 1, transform: "rotate(45deg) scale(0.8)" } : {}),
  };

  return (
    // 語の途中で折り返さない（細いパネルで「ステ/ップ」と割れていた）。折り返しは項目の単位
    <span style={{ whiteSpace: "nowrap" }}>
      <span style={dotStyle} />
      {label}
    </span>
  );
}

// ── スタイル定数 ──

const panelStyle: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: 8,
  background: "var(--color-background)",
  overflow: "hidden",
  // 右パネルの高さいっぱいに広がり、凡例の行数が変わってもグラフ領域が残りを使う。
  // min-content: 窓が低くてグラフ領域の下限（380px）を割るときは、パネル側を伸ばして
  // 外側のスクロールに任せる（枠の中で切らない）
  display: "flex",
  flexDirection: "column",
  height: "100%",
  minHeight: "min-content",
};

// 拡大中はグラフ領域を描かない（モーダル側だけ）ので、パネルは凡例の背丈に縮める
const panelStyleCollapsed: React.CSSProperties = { ...panelStyle, height: "auto", minHeight: 0 };

const legendBarStyle: React.CSSProperties = {
  display: "flex",
  // 細いパネルでは項目の単位で折り返す（行間は詰めめの 2px、項目の間は 12px のまま）
  flexWrap: "wrap",
  gap: "2px 12px",
  padding: "6px 12px",
  borderBottom: "1px solid var(--color-muted)",
  fontSize: 10,
  color: "var(--color-muted-foreground)",
  alignItems: "center",
};

const expandBtnStyle: React.CSSProperties = {
  padding: "2px 6px",
  fontSize: 14,
  lineHeight: 1,
  background: "var(--color-muted)",
  border: "1px solid var(--color-border)",
  borderRadius: 4,
  cursor: "pointer",
  color: "var(--color-muted-foreground)",
};


const modalOverlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 9999,
  background: "rgba(0, 0, 0, 0.5)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const modalContentStyle: React.CSSProperties = {
  width: "calc(100vw - 64px)",
  height: "calc(100dvh - 64px)",
  background: "var(--color-background)",
  borderRadius: 12,
  border: "1px solid var(--color-border)",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
};
