import { describe, expect, it } from "vitest";
import type { GraphiumIndex } from "../navigation/index-file";
import type { ProcessIndex, ProcessIndexEntry } from "./process-index";
import { buildStepLineage } from "./step-lineage";
import { buildStepLineageFlow, LINEAGE_FLOW_NODE_LIMIT } from "./step-lineage-flow";

const T0 = "2026-12-01T00:00:00.000Z";
function proc(noteId: string, opts: { stepCount?: number; output?: string; links?: any[]; input?: string } = {}): ProcessIndexEntry {
  const steps = Array.from({ length: opts.stepCount ?? 1 }, (_, i) => ({ id: `${noteId}-s${i}`, name: `${noteId}${i}`, params: [] }));
  const entities: any[] = [];
  const edges: any[] = [];
  if (opts.output) {
    entities.push({ id: "o", label: opts.output, kind: "output", attrs: [], rowIdentity: `row-${opts.output}` });
    edges.push({ id: "g", kind: "generates", source: steps[0].id, target: "o" });
  }
  if (opts.input) {
    entities.push({ id: "i", label: opts.input, kind: "material", attrs: [], rowIdentity: `in-${opts.input}` });
    edges.push({ id: "u", kind: "used", source: "i", target: steps[0].id });
  }
  return {
    noteId, title: noteId, sourceModifiedAt: T0, projectedAt: T0,
    graph: { steps, entities, edges }, crossNoteLinks: opts.links ?? [],
    summary: { stepCount: steps.length, materialCount: 0, toolCount: 0, outputCount: 0, branching: false },
  } as unknown as ProcessIndexEntry;
}
const idx = (processes: ProcessIndexEntry[]): ProcessIndex => ({ version: 1, updatedAt: T0, processes });
const notes = (entries: Record<string, { from?: string; at?: string }>): GraphiumIndex =>
  ({
    version: 1, updatedAt: T0,
    notes: Object.entries(entries).map(([noteId, n]) => ({
      noteId, title: noteId, createdAt: T0, derivedFromNoteId: n.from,
      outgoingLinks: Object.entries(entries)
        .filter(([, c]) => c.from === noteId)
        .map(([child, c]) => ({ targetNoteId: child, targetBlockId: c.at, layer: "prov", via: "noteLink" })),
    })),
  }) as unknown as GraphiumIndex;
const receive = (step: string, from: string, fromStep: string, output: string, input: string) => ({
  id: "x", type: "informed_by", layer: "prov", sourceBlockId: step, targetBlockId: fromStep, targetNoteId: from,
  targetEntityId: `row-${output}`, targetEntityStable: true, targetSourceModifiedAt: T0, sourceEntityId: `in-${input}`,
});
const flowOf = (processes: ProcessIndexEntry[], index: GraphiumIndex, selected: string | null = null) =>
  buildStepLineageFlow(buildStepLineage(processes, index)[0], idx(processes), index, selected);

describe("buildStepLineageFlow", () => {
  it("どのノートを選んでも流れ全体を 1 枚にし、選んだノートの帯に印を付ける", () => {
    const processes = [proc("合成", { stepCount: 2 }), proc("焼成"), proc("測定")];
    const index = notes({ 合成: {}, 焼成: { from: "合成", at: "合成-s1" }, 測定: { from: "焼成", at: "焼成-s0" } });
    const flow = flowOf(processes, index, "焼成")!;
    expect(flow.steps.map((s) => s.name)).toEqual(["合成0", "合成1", "焼成0", "測定0"]);
    expect(flow.steps.map((s) => s.group?.highlight)).toEqual([undefined, undefined, "focus", undefined]);
    // 受け渡しが無くても、続きのもとになったステップから線が出る（最後のステップとは限らない）
    expect(flow.edges.map((e) => [e.kind, e.source, e.target])).toEqual([
      ["orderOnly", "合成::合成-s1", "焼成::焼成-s0"],
      ["orderOnly", "焼成::焼成-s0", "測定::測定-s0"],
    ]);
  });

  it("受け渡しがあれば、できたものから使ったものへつなぎ、順番だけの線は重ねない", () => {
    const processes = [
      proc("合成", { output: "粉" }),
      proc("焼成", { input: "粉", links: [receive("焼成-s0", "合成", "合成-s0", "粉", "粉")] }),
    ];
    const flow = flowOf(processes, notes({ 合成: {}, 焼成: { from: "合成", at: "合成-s0" } }))!;
    const across = flow.edges.filter((e) => e.source.split("::")[0] !== e.target.split("::")[0]);
    expect(across.map((e) => [e.kind, e.source, e.target])).toEqual([["used", "合成::o", "焼成::i"]]);
  });

  it("もとになったステップが分からなければ線を引かない", () => {
    const flow = flowOf([proc("合成"), proc("焼成")], notes({ 合成: {}, 焼成: { from: "合成" } }))!;
    expect(flow.edges).toEqual([]);
  });

  it("ノートが 1 枚だけ・大きすぎる流れでは作らない", () => {
    expect(flowOf([proc("合成")], notes({ 合成: {} }))).toBeNull();
    const big = [proc("合成", { stepCount: LINEAGE_FLOW_NODE_LIMIT }), proc("焼成")];
    expect(flowOf(big, notes({ 合成: {}, 焼成: { from: "合成" } }))).toBeNull();
  });
});
