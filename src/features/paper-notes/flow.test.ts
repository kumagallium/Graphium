import { describe, expect, it } from "vitest";
import type { FlowEdge, FlowGraphData, FlowStep } from "../network-graph/activity-graph-adapter";
import { buildPaperFlow } from "./flow";

const step = (id: string, name: string): FlowStep => ({ id, name, params: [] });
const edge = (id: string, kind: FlowEdge["kind"], source: string, target: string): FlowEdge => ({
  id,
  kind,
  source,
  target,
});
const steps = [
  { blockId: "s1", title: "混合" },
  { blockId: "s2", title: "焼成" },
  { blockId: "s3", title: "測定" },
];
const graph = (edges: FlowEdge[]): FlowGraphData => ({
  steps: [step("s1", "混合"), step("s2", "焼成"), step("s3", "測定"), step("s9", "別のノートの手順")],
  entities: [],
  edges,
});

describe("buildPaperFlow", () => {
  it("グラフが無い・線が無いときは図なし", () => {
    expect(buildPaperFlow(null, steps).edges).toEqual([]);
    expect(buildPaperFlow(undefined, steps).edges).toEqual([]);
    expect(buildPaperFlow(graph([]), steps).edges).toEqual([]);
    expect(buildPaperFlow(null, steps).targetOf(1, 2)).toBeNull();
    expect(buildPaperFlow(null, steps).printed).toBe(false);
    expect(buildPaperFlow(graph([]), steps).printed).toBe(false);
  });

  it("線が 1 本でもあれば printed。矢印にならない線だけでも printed は true（edges は空）", () => {
    const f = buildPaperFlow(graph([edge("o1", "orderOnly", "s1", "s9")]), steps);
    expect(f.edges).toEqual([]);
    expect(f.printed).toBe(true);
    expect(buildPaperFlow(graph([edge("o1", "orderOnly", "s1", "s2")]), steps).printed).toBe(true);
  });

  it("orderOnly の線を番号の組にし、付け先は blockId の組", () => {
    const f = buildPaperFlow(graph([edge("o1", "orderOnly", "s1", "s2")]), steps);
    expect(f.edges).toEqual([{ from: 1, to: 2 }]);
    expect(f.targetOf(1, 2)).toMatchObject({ graph: "steps", from: "s1", to: "s2", fromLabel: "混合", toLabel: "焼成" });
    expect(f.targetOf(2, 1)).toBeNull();
  });

  it("材料を挟む線（generates + used）は 1 つの組にまとまる", () => {
    const f = buildPaperFlow(
      graph([
        edge("g", "generates", "s1", "powder"),
        edge("u", "used", "powder", "s2"),
        edge("o", "orderOnly", "s1", "s2"),
      ]),
      steps,
    );
    expect(f.edges).toEqual([{ from: 1, to: 2 }]);
  });

  it("steps に無い端の組は捨てる", () => {
    const f = buildPaperFlow(
      graph([edge("o1", "orderOnly", "s2", "s9"), edge("o2", "orderOnly", "s2", "s3")]),
      steps,
    );
    expect(f.edges).toEqual([{ from: 2, to: 3 }]);
    expect(f.targetOf(2, 9)).toBeNull();
  });

  it("200 本を超える図は図なし", () => {
    const many: FlowStep[] = Array.from({ length: 202 }, (_, i) => step(`m${i}`, `m${i}`));
    const manySteps = many.map((s) => ({ blockId: s.id, title: s.name }));
    const edges = many.slice(1).map((s, i) => edge(`e${i}`, "orderOnly", many[i].id, s.id));
    const f = buildPaperFlow({ steps: many, entities: [], edges }, manySteps);
    expect(f.edges).toEqual([]);
    // 箱が 120 を超えるので、印刷にも図は出ない（isPrintableFlow）
    expect(f.printed).toBe(false);
  });
});

describe("buildPaperFlow: 図が印刷される条件は印刷と同じ", () => {
  it("箱が多すぎるグラフは、線があっても図なし（印刷が従来の図に落ちるノートで、図の指示文を送らない）", () => {
    const steps = Array.from({ length: 121 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, params: [] }));
    const graph = {
      steps,
      entities: [],
      edges: [{ id: "e", kind: "orderOnly" as const, source: "s0", target: "s1" }],
    };
    const flow = buildPaperFlow(graph, steps.map((s) => ({ blockId: s.id, title: s.name })));
    expect(flow.printed).toBe(false);
  });
});
