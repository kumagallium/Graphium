// 印刷の末尾の「工程の図」（ステップが箱・ステップ間が矢印）の矢印を、紙の読み取りに渡す形にする純関数。
// 矢印の付け先は線のメモ（edge-memo.ts の MemoSourceEdge）と同じ組で指す。

import type { FlowGraphData } from "../network-graph/activity-graph-adapter";
import { buildEdgeMemoResolver } from "../network-graph/edge-memo";
import type { MemoSourceEdge } from "../mobile-capture";
import { isPrintableFlow } from "../pdf-export/print-flow";
import type { PaperStep } from "./types";

/** サーバーが受ける矢印の上限（services/paper-notes.ts の MAX_PAPER_FLOW_EDGES と同じ） */
const MAX_FLOW_EDGES = 200;

/** 工程の図の箱 1 つの付け先。工程ノートがあればそのノート、無ければ計画ノートの表のブロック（行の名前を添える） */
export type PaperBoxTarget =
  // note のときも、ノートが見つからないときの落とし先として行（表のブロックと行の名前）を持つ
  | { kind: "note"; noteId: string; title: string; tableBlockId: string; rowName: string }
  | { kind: "row"; tableBlockId: string; rowName: string };

export type PaperFlow = {
  /** ステップ番号（steps の添字 + 1）の組。線のメモを付けられる矢印だけ */
  edges: { from: number; to: number }[];
  /** 図が印刷されるか（印刷と同じ判定 isPrintableFlow）。ステップ間の矢印が 0 本でも true になりうる */
  printed: boolean;
  /** 読み取りの組から線のメモの付け先を引く。線が消えていれば null */
  targetOf: (from: number, to: number) => MemoSourceEdge | null;
  /** 工程の図の箱（番号は添字 + 1）。ステップの図では null */
  boxes: { title: string }[] | null;
  /** 箱の番号から、工程のメモの付け先を引く。ステップの図・範囲外は null */
  boxTarget: (n: number) => PaperBoxTarget | null;
  /**
   * 箱の識別キー（行の安定 ID。無ければ図のノード id）。番号は表の並びで変わるので、
   * 保存の直前に作り直した図とは、番号ではなくこのキーで突き合わせる。ステップの図では null
   */
  boxKeys: string[] | null;
};

export function buildPaperFlow(graph: FlowGraphData | null | undefined, steps: PaperStep[]): PaperFlow {
  const printed = !!graph && isPrintableFlow(graph);
  const none: PaperFlow = { edges: [], printed, targetOf: () => null, boxes: null, boxTarget: () => null, boxKeys: null };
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
  return { edges, printed, targetOf: (from, to) => targets.get(`${from}>${to}`) ?? null, boxes: null, boxTarget: () => null, boxKeys: null };
}

/**
 * 計画ノートの印刷の末尾の「工程グラフ」（表の 1 行 = 工程の箱）を、紙の読み取りに渡す形にする。
 * 箱 = noteRef のある step（出現順・番号は 1 から）。矢印 = 線のメモの判定（plan）で付け先のある組を、
 * 両端の行の安定 ID → 箱の番号に引いたもの（重複は 1 本・200 本まで）
 */
export function buildPlanPaperFlow(graph: FlowGraphData | null | undefined): PaperFlow {
  const printed = !!graph && isPrintableFlow(graph);
  const empty: PaperFlow = { edges: [], printed, targetOf: () => null, boxes: null, boxTarget: () => null, boxKeys: null };
  if (!graph) return empty;
  const boxSteps = graph.steps.filter((s) => !!s.noteRef);
  if (boxSteps.length === 0) return empty;
  const numberOfRow = new Map<string, number>();
  boxSteps.forEach((s, i) => {
    const rowId = s.noteRef?.rowId;
    if (rowId && !numberOfRow.has(rowId)) numberOfRow.set(rowId, i + 1);
  });
  const resolve = buildEdgeMemoResolver("plan", graph);
  const targets = new Map<string, MemoSourceEdge>();
  const edges: { from: number; to: number }[] = [];
  for (const e of graph.edges) {
    const target = resolve(e);
    if (!target) continue;
    const from = numberOfRow.get(target.from);
    const to = numberOfRow.get(target.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}>${to}`;
    if (targets.has(key)) continue;
    targets.set(key, target);
    edges.push({ from, to });
  }
  // 多すぎる矢印は送らない（箱だけの図として扱う）
  const tooMany = edges.length > MAX_FLOW_EDGES;
  return {
    edges: tooMany ? [] : edges,
    printed,
    targetOf: tooMany ? () => null : (from, to) => targets.get(`${from}>${to}`) ?? null,
    boxes: boxSteps.map((s) => ({ title: s.name })),
    boxKeys: boxSteps.map((s) => s.noteRef?.rowId ?? s.id),
    boxTarget: (n) => {
      const s = boxSteps[n - 1];
      const ref = s?.noteRef;
      if (!s || !ref) return null;
      // ゴミ箱・アーカイブ・同名の行は、工程ノートへは書かず、計画ノートの表のメモにする
      // （利用者が一覧で見ているのは行の名前で、その先のノートの状態は見えないため）
      return ref.noteId && !ref.state
        ? { kind: "note", noteId: ref.noteId, title: s.name, tableBlockId: ref.tableBlockId, rowName: s.name }
        : { kind: "row", tableBlockId: ref.tableBlockId, rowName: s.name };
    },
  };
}
