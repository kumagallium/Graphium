// 流れ（複数のノートにまたがるステップ）を、ノートごとの帯で 1 枚の図にする純関数。
//
// 帯の中は、ノートを開いたときのステップの図と同じもの（process-index の graph）。
// 帯をまたぐ線は 2 種類:
//   - 受け渡し: 前のノートの「できたもの」→ 次のノートの「使ったもの」
//   - 続き: 受け渡しが無いとき、続きのもとになったステップ → 続きの最初のステップ（順番だけの線）
// もとになったステップが分からないとき（ふつうの派生など）は、推測で線を引かない。

import type { GraphiumIndex } from "../navigation/index-file";
import type { FlowEdge, FlowEntity, FlowGraphData, FlowGroup, FlowStep } from "./activity-graph-adapter";
import { addCrossNoteOriginsToFlowGraph } from "./cross-note-flow";
import { createCrossNoteOutputResolver, type ProcessIndex } from "./process-index";
import { flattenLineage, type LineageGroup } from "./step-lineage";

/** これより多いと 1 枚に収めても読めないので、流れ全体の図は作らない（ステップ＋もの） */
export const LINEAGE_FLOW_NODE_LIMIT = 150;

const nodeId = (noteId: string, id: string) => `${noteId}::${id}`;
const identityOf = (e: FlowEntity) => e.rowIdentity ?? e.entityId ?? e.id;

/** ノートが 1 枚だけ・大きすぎるときは null（呼び出し側は、選んだノートだけの図を出す） */
export function buildStepLineageFlow(
  group: LineageGroup,
  processIndex: ProcessIndex | null,
  noteIndex: GraphiumIndex | null,
  selectedNoteId: string | null,
): FlowGraphData | null {
  const rows = flattenLineage(group.root).flatMap(({ node }) => (node.process ? [node.process] : []));
  if (rows.length < 2) return null;
  const size = rows.reduce((sum, p) => sum + p.graph.steps.length + p.graph.entities.length, 0);
  if (size > LINEAGE_FLOW_NODE_LIMIT) return null;

  const processOf = new Map(rows.map((p) => [p.noteId, p]));
  const steps = new Map<string, FlowStep>();
  const entities: FlowEntity[] = [];
  const edges = new Map<string, FlowEdge>();
  const resolve = createCrossNoteOutputResolver(processIndex);

  rows.forEach((process, index) => {
    const { noteId } = process;
    const band: FlowGroup = {
      id: noteId,
      label: process.title,
      index,
      ...(noteId === selectedNoteId ? { highlight: "focus" as const } : {}),
      openRef: { noteId, tableBlockId: "lineage", rowIndex: index, action: "open" },
    };
    // この流れの外から受け取っている物は、これまでの図と同じく、もとのステップを 1 つだけ添える
    const outside = (process.crossNoteLinks ?? []).filter((l) => l.targetNoteId && !processOf.has(l.targetNoteId));
    const graph = addCrossNoteOriginsToFlowGraph(process.graph, outside, processIndex);
    const external = new Set(graph.steps.filter((s) => s.externalOrigin).map((s) => s.id));
    const idOf = (id: string) => (external.has(id) ? id : nodeId(noteId, id));
    for (const s of graph.steps) {
      if (external.has(s.id)) steps.set(s.id, s);
      else steps.set(idOf(s.id), { ...s, id: idOf(s.id), group: band });
    }
    for (const e of graph.entities) entities.push({ ...e, id: idOf(e.id), group: band });
    for (const e of graph.edges) {
      const id = nodeId(noteId, e.id);
      edges.set(id, { ...e, id, source: idOf(e.source), target: idOf(e.target) });
    }
  });

  /** 線でつながったノートの組（"渡す側->受け取る側"） */
  const linked = new Set<string>();
  for (const process of rows) {
    for (const link of process.crossNoteLinks ?? []) {
      if (link.type !== "informed_by" || !link.targetNoteId || !link.targetEntityId) continue;
      const producer = processOf.get(link.targetNoteId);
      if (!producer || producer === process) continue;
      const resolved = resolve({
        noteId: link.targetNoteId,
        sourceModifiedAt: link.targetSourceModifiedAt,
        stepId: link.targetBlockId,
        entityIdentity: link.targetEntityId,
        identityStable: link.targetEntityStable,
        outputIndex: link.targetEntityIndex,
        outputCount: link.targetEntityCount,
      });
      const output = resolved && producer.graph.entities.find((e) => identityOf(e) === resolved.entityIdentity);
      const input = link.sourceEntityId
        ? process.graph.entities.find(
            (e) => e.entityId === link.sourceEntityId || e.rowIdentity === link.sourceEntityId,
          )
        : undefined;
      const target = input?.id ?? process.graph.steps.find((s) => s.id === link.sourceBlockId)?.id;
      if (!output || !target) continue;
      const from = nodeId(producer.noteId, output.id);
      const to = nodeId(process.noteId, target);
      edges.set(`handoff:${from}->${to}`, { id: `handoff:${from}->${to}`, kind: "used", source: from, target: to });
      linked.add(`${producer.noteId}->${process.noteId}`);
    }
  }

  const noteOf = new Map((noteIndex?.notes ?? []).map((n) => [n.noteId, n]));
  for (const process of rows) {
    const parent = processOf.get(noteOf.get(process.noteId)?.derivedFromNoteId ?? "");
    const first = process.graph.steps[0];
    if (!parent || !first || linked.has(`${parent.noteId}->${process.noteId}`)) continue;
    const origins = (noteOf.get(parent.noteId)?.outgoingLinks ?? []).filter(
      (l) => l.via === "noteLink" && l.targetNoteId === process.noteId,
    );
    const step = parent.graph.steps.find((s) => origins.some((l) => l.targetBlockId === s.id));
    if (!step) continue;
    const source = nodeId(parent.noteId, step.id);
    const target = nodeId(process.noteId, first.id);
    edges.set(`continue:${source}->${target}`, { id: `continue:${source}->${target}`, kind: "orderOnly", source, target });
  }

  return { steps: [...steps.values()], entities, edges: [...edges.values()] };
}
