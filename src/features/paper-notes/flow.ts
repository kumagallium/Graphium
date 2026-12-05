// 印刷の末尾の「工程の図」（ステップが箱・ステップ間が矢印）の矢印を、紙の読み取りに渡す形にする純関数。
// 矢印の付け先は線のメモ（edge-memo.ts の MemoSourceEdge）と同じ組で指す。

import type { FlowGraphData } from "../network-graph/activity-graph-adapter";
import { buildEdgeMemoResolver } from "../network-graph/edge-memo";
import type { MemoSourceEdge } from "../mobile-capture";
import { isPrintableFlow } from "../pdf-export/print-flow";
import type { PaperStep } from "./types";

/** サーバーが受ける矢印の上限（services/paper-notes.ts の MAX_PAPER_FLOW_EDGES と同じ） */
const MAX_FLOW_EDGES = 200;

export type PaperFlow = {
  /** ステップ番号（steps の添字 + 1）の組。線のメモを付けられる矢印だけ */
  edges: { from: number; to: number }[];
  /** 図が印刷されるか（印刷と同じ判定 isPrintableFlow）。ステップ間の矢印が 0 本でも true になりうる */
  printed: boolean;
  /** 読み取りの組から線のメモの付け先を引く。線が消えていれば null */
  targetOf: (from: number, to: number) => MemoSourceEdge | null;
};

export function buildPaperFlow(graph: FlowGraphData | null | undefined, steps: PaperStep[]): PaperFlow {
  const printed = !!graph && isPrintableFlow(graph);
  const none: PaperFlow = { edges: [], printed, targetOf: () => null };
  if (!graph || graph.edges.length === 0 || steps.length === 0) return none;
  const numberOf = new Map<string, number>();
  steps.forEach((s, i) => {
    if (!numberOf.has(s.blockId)) numberOf.set(s.blockId, i + 1);
  });
  const resolve = buildEdgeMemoResolver("steps", graph);
  // 材料を挟む線（generates + used）は同じ組になるので、組で 1 つにまとめる
  const targets = new Map<string, MemoSourceEdge>();
  const edges: { from: number; to: number }[] = [];
  for (const e of graph.edges) {
    const target = resolve(e);
    if (!target) continue;
    const from = numberOf.get(target.from);
    const to = numberOf.get(target.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}>${to}`;
    if (targets.has(key)) continue;
    targets.set(key, target);
    edges.push({ from, to });
  }
  // 多すぎる図は送らない（図なしとして扱う）
  if (edges.length === 0 || edges.length > MAX_FLOW_EDGES) return none;
  return { edges, printed, targetOf: (from, to) => targets.get(`${from}>${to}`) ?? null };
}
