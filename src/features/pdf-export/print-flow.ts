// 印刷用の「工程の図」（ステップのあるノートの末尾に 1 ページで出す SVG）
//
// 画面右の「ステップ」パネルの図（React Flow の StepFlowView）と同じ構造を、
// 紙に手で書き込める大きさのベクターで描き直す。旧来の Cytoscape の PNG は
// ラベルつきの計画で字が 1mm ほどになり、書き込めなかった。
// 白地に細い線で描くのは、手書きの文字が目立つようにするため。
// 色は CSS 変数に頼らず 16 進で持つ（SVG の属性では var() が当てにならない）。

import { layoutStepFlow } from "../network-graph/elk-flow-layout";
import type { FlowEdgeKind, FlowGraphData } from "../network-graph/activity-graph-adapter";
import { KIND_PALETTE } from "../network-graph/flow-palette";

/** ステップの図として描く箱（ステップ・材料など）の数の上限。超えるノートは従来の PROV グラフのまま */
export const MAX_PRINT_FLOW_NODES = 120;

/**
 * このグラフを、印刷の末尾の「ステップの図」として描くか。
 * 線が 1 本も無い（箱が横一列に並ぶだけ）・箱が多すぎる（1 ページに収めると読めない）ときは描かない。
 * 紙の写真の読み取り（paper-notes/flow.ts）も同じ判定で「紙に図があるか」を決める
 */
export function isPrintableFlow(graph: Pick<FlowGraphData, "steps" | "entities" | "edges">): boolean {
  return graph.edges.length > 0 && graph.steps.length + graph.entities.length <= MAX_PRINT_FLOW_NODES;
}

/** 印刷の末尾に描く図の種類。plan = 計画ノートの工程グラフ / steps = ステップの図 */
export type PrintFlowKind = "plan" | "steps";

/**
 * 末尾にどの図を描くかを決める（純関数）。
 * 計画ノートの工程グラフが描けるならそれを優先し、描けない・無いときはステップの図
 * （getStepsFlow は工程グラフを使わないときだけ呼ぶ）。どちらも描けなければ null
 * （呼び出し側は従来の PROV グラフの画像に戻す）
 */
export function choosePrintFlow(
  planFlowGraph: FlowGraphData | null | undefined,
  getStepsFlow: () => FlowGraphData | null,
): { kind: PrintFlowKind; graph: FlowGraphData } | null {
  if (planFlowGraph && isPrintableFlow(planFlowGraph)) return { kind: "plan", graph: planFlowGraph };
  const steps = getStepsFlow();
  if (steps && isPrintableFlow(steps)) return { kind: "steps", graph: steps };
  return null;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export type PrintFlowNode = {
  id: string;
  kind: "step" | "material" | "tool" | "output" | "block";
  label: string;
  width: number;
  height: number;
  /** 別ノートから来た step（灰色の点線の枠で描く） */
  external?: boolean;
};

export type PrintFlowEdge = { id: string; kind: FlowEdgeKind; source: string; target: string };

const STEP_W = 200;
const STEP_H = 48;
const ENTITY_H = 30;
/** 書き込む余白（ELK に渡すノードの膨らみ。描画では中央に元の大きさで置く） */
const PAD_X = 56;
const PAD_Y = 40;
const VIEW_MARGIN = 24;
const GRAY = "#9a9a9a";

/** 全角 = font px・半角 = 約 0.6 font px の見積もり幅 */
function charWidth(ch: string, fontPx: number, half: number): number {
  return ch.charCodeAt(0) > 0x7f ? fontPx : half;
}

function estimateWidth(text: string, fontPx: number, half: number): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, fontPx, half);
  return w;
}

/** 幅に収まらなければ「…」で切る */
function truncateToWidth(text: string, maxPx: number, fontPx: number, half: number): string {
  if (estimateWidth(text, fontPx, half) <= maxPx) return text;
  const ellipsis = charWidth("…", fontPx, half);
  let w = 0;
  let out = "";
  for (const ch of text) {
    const cw = charWidth(ch, fontPx, half);
    if (w + cw + ellipsis > maxPx) break;
    out += ch;
    w += cw;
  }
  return out + "…";
}

/** 画面のグラフデータを、大きさ付きの印刷用ノード・線にする（純関数） */
export function printFlowModel(graph: FlowGraphData): { nodes: PrintFlowNode[]; edges: PrintFlowEdge[] } {
  const nodes: PrintFlowNode[] = [];
  for (const s of graph.steps) {
    nodes.push({
      id: s.id,
      kind: "step",
      label: truncateToWidth(s.name ?? "", STEP_W - 24, 14, 8.4),
      width: STEP_W,
      height: STEP_H,
      ...(s.externalOrigin ? { external: true } : {}),
    });
  }
  for (const e of graph.entities) {
    const raw = e.label ?? "";
    const width = Math.min(190, Math.max(90, Math.ceil(estimateWidth(raw, 12, 7)) + 24));
    nodes.push({
      id: e.id,
      kind: e.kind,
      label: truncateToWidth(raw, width - 24, 12, 7),
      width,
      height: ENTITY_H,
    });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges: PrintFlowEdge[] = graph.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ id: e.id, kind: e.kind, source: e.source, target: e.target }));
  return { nodes, edges };
}

const ENTITY_FILL: Record<string, string> = {
  material: "#eef4ef",
  tool: "#f8f1e4",
  output: "#f8e9e6",
  block: "#f4f4f4",
};

function nodeStroke(kind: PrintFlowNode["kind"]): string {
  if (kind === "step") return KIND_PALETTE.activity.main;
  if (kind === "block") return GRAY;
  return KIND_PALETTE[kind].main;
}

function edgeStyle(kind: FlowEdgeKind): { color: string; dash?: string } {
  if (kind === "used") return { color: KIND_PALETTE.material.main };
  if (kind === "generates") return { color: KIND_PALETTE.output.main };
  if (kind === "orderOnly") return { color: KIND_PALETTE.activity.main, dash: "5 4" };
  return { color: GRAY, dash: "5 4" };
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

let svgSeq = 0;

/**
 * 印刷用の工程の図（SVG）を作る。steps が 0 のときは null。
 * ELK には各ノードを (+56, +40) に膨らませて渡し、書き込む余白を作る。
 */
export async function buildPrintFlowSvg(
  graph: FlowGraphData,
  opts?: { maxWidth?: number; maxHeight?: number },
): Promise<SVGSVGElement | null> {
  if (graph.steps.length === 0) return null;
  const maxWidth = opts?.maxWidth ?? 680;
  const maxHeight = opts?.maxHeight ?? 880;

  const { nodes, edges } = printFlowModel(graph);
  const positions = await layoutStepFlow(
    nodes.map((n) => ({ id: n.id, width: n.width + PAD_X, height: n.height + PAD_Y })),
    edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
    { direction: "DOWN" },
  );

  // 元の大きさでの配置（膨らませた枠の中央）
  const placed = new Map<string, { node: PrintFlowNode; x: number; y: number }>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const p = positions.get(n.id);
    if (!p) continue;
    const x = p.x + PAD_X / 2;
    const y = p.y + PAD_Y / 2;
    placed.set(n.id, { node: n, x, y });
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + n.width);
    maxY = Math.max(maxY, y + n.height);
  }
  if (placed.size === 0) return null;

  const vbX = minX - VIEW_MARGIN;
  const vbY = minY - VIEW_MARGIN;
  const vbW = maxX - minX + VIEW_MARGIN * 2;
  const vbH = maxY - minY + VIEW_MARGIN * 2;
  const scale = Math.min(1.25, maxWidth / vbW, maxHeight / vbH);

  const svg = svgEl("svg", {
    xmlns: SVG_NS,
    viewBox: `${vbX} ${vbY} ${vbW} ${vbH}`,
    width: Math.round(vbW * scale * 100) / 100,
    height: Math.round(vbH * scale * 100) / 100,
  });
  svg.setAttribute("font-family", "system-ui, -apple-system, 'Hiragino Sans', 'Yu Gothic', sans-serif");

  // 矢じり（色ごとに 1 つ）
  const seq = ++svgSeq;
  const markerIds = new Map<string, string>();
  const defs = svgEl("defs", {});
  const markerFor = (color: string): string => {
    const known = markerIds.get(color);
    if (known) return known;
    const id = `pf-arrow-${seq}-${markerIds.size}`;
    markerIds.set(color, id);
    const marker = svgEl("marker", {
      id,
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 8,
      markerHeight: 8,
      orient: "auto-start-reverse",
    });
    marker.appendChild(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: color }));
    defs.appendChild(marker);
    return id;
  };

  // 線（ノードの下に描く）
  const edgeLayer = svgEl("g", { "data-layer": "edges" });
  for (const e of edges) {
    const s = placed.get(e.source);
    const t = placed.get(e.target);
    if (!s || !t) continue;
    const x1 = s.x + s.node.width / 2;
    const y1 = s.y + s.node.height;
    const x2 = t.x + t.node.width / 2;
    const y2 = t.y;
    const dy = Math.max(20, Math.abs(y2 - y1) / 2);
    const style = edgeStyle(e.kind);
    const path = svgEl("path", {
      d: `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`,
      fill: "none",
      stroke: style.color,
      "stroke-width": 1.4,
      "marker-end": `url(#${markerFor(style.color)})`,
    });
    if (style.dash) path.setAttribute("stroke-dasharray", style.dash);
    edgeLayer.appendChild(path);
  }

  // ノード
  const nodeLayer = svgEl("g", { "data-layer": "nodes" });
  for (const { node, x, y } of placed.values()) {
    const g = svgEl("g", { "data-node-id": node.id, "data-kind": node.kind });
    if (node.kind === "step") {
      const rect = svgEl("rect", {
        x,
        y,
        width: node.width,
        height: node.height,
        rx: 8,
        fill: "#fff",
        stroke: node.external ? GRAY : nodeStroke("step"),
        "stroke-width": 1.5,
      });
      if (node.external) rect.setAttribute("stroke-dasharray", "4 3");
      g.appendChild(rect);
      const text = svgEl("text", {
        x: x + 12,
        y: y + node.height / 2,
        "font-size": 14,
        "font-weight": 600,
        "dominant-baseline": "central",
        fill: "#222",
      });
      text.textContent = node.label;
      g.appendChild(text);
    } else {
      g.appendChild(
        svgEl("rect", {
          x,
          y,
          width: node.width,
          height: node.height,
          rx: 14,
          fill: ENTITY_FILL[node.kind] ?? "#f4f4f4",
          stroke: nodeStroke(node.kind),
          "stroke-width": 1.2,
        }),
      );
      const text = svgEl("text", {
        x: x + node.width / 2,
        y: y + node.height / 2,
        "font-size": 12,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        fill: "#333",
      });
      text.textContent = node.label;
      g.appendChild(text);
    }
    nodeLayer.appendChild(g);
  }

  svg.appendChild(defs);
  svg.appendChild(edgeLayer);
  svg.appendChild(nodeLayer);
  return svg;
}
