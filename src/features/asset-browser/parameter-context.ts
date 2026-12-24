// 「パラメータ」の一覧で、値だけの行に「何の値か・どのステップか」を添えるための引き当て。
// ステップの索引（process-index）に既にある情報だけを使う。分からないものは出さない。

import type { ProcessIndex } from "../network-graph/process-index";

export type ParameterContext = {
  /** 値が付いている材料・道具・できたものの名前（ステップに直接付く値には無い） */
  item?: string;
  step?: string;
};

export function parameterContextKey(noteId: string, entityId: string): string {
  return `${noteId}\n${entityId}`;
}

/** (ノート, 本文のハイライトの entityId) → その値の持ち主とステップ */
export function buildParameterContexts(processIndex: ProcessIndex | null | undefined): Map<string, ParameterContext> {
  const map = new Map<string, ParameterContext>();
  for (const { noteId, graph } of processIndex?.processes ?? []) {
    const stepNames = new Map(graph.steps.map((s) => [s.id, s.name]));
    for (const step of graph.steps) {
      for (const p of step.params) {
        if (p.entityId) map.set(parameterContextKey(noteId, p.entityId), { step: step.name });
      }
    }
    for (const entity of graph.entities) {
      // 使う側・作った側のステップ。2 つ以上に渡る物は、作った側を優先する
      const edge =
        graph.edges.find((e) => e.kind === "generates" && e.target === entity.id) ??
        graph.edges.find((e) => e.kind === "used" && e.source === entity.id);
      const step = edge ? stepNames.get(edge.kind === "generates" ? edge.source : edge.target) : undefined;
      for (const attr of entity.attrs) {
        if (attr.entityId) map.set(parameterContextKey(noteId, attr.entityId), { item: entity.label, step });
      }
    }
  }
  return map;
}
