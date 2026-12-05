import { describe, expect, it } from "vitest";
import type { FlowEdge, FlowGraphData, FlowStep } from "../network-graph/activity-graph-adapter";
import { buildPaperFlow, buildPlanPaperFlow } from "./flow";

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

describe("buildPlanPaperFlow", () => {
  const pstep = (id: string, name: string, rowId: string | undefined, noteId: string | null): FlowStep => ({
    id,
    name,
    params: [],
    noteRef: { noteId, tableBlockId: "tbl1", rowIndex: 1, ...(rowId ? { rowId } : {}) },
  });
  const planEdge = (id: string, kind: "planned" | "used", from: string, to: string): FlowEdge => ({
    id,
    kind,
    source: from,
    target: to,
    pair: { from, to },
  });
  const pgraph = (edges: FlowEdge[]): FlowGraphData => ({
    steps: [
      pstep("op1", "混合", "r1", "n1"),
      step("plain", "noteRef の無い step"),
      pstep("op2", "焼成", "r2", null),
      pstep("op3", "測定", "r3", "n3"),
    ],
    entities: [],
    edges,
  });

  it("グラフが無いときは箱なし", () => {
    const f = buildPlanPaperFlow(null);
    expect(f.boxes).toBeNull();
    expect(f.printed).toBe(false);
    expect(f.boxTarget(1)).toBeNull();
  });

  it("箱は noteRef のある step（出現順・番号は 1 から）", () => {
    const f = buildPlanPaperFlow(pgraph([planEdge("e1", "planned", "op1", "op2")]));
    expect(f.boxes).toEqual([{ title: "混合" }, { title: "焼成" }, { title: "測定" }]);
    expect(f.printed).toBe(true);
  });

  it("矢印は行の安定 ID の組を箱の番号に引く。予定と実績の重複は 1 本。targetOf は graph: plan", () => {
    const f = buildPlanPaperFlow(
      pgraph([planEdge("e1", "planned", "op1", "op2"), planEdge("e2", "used", "op1", "op2"), planEdge("e3", "planned", "op2", "op3")]),
    );
    expect(f.edges).toEqual([{ from: 1, to: 2 }, { from: 2, to: 3 }]);
    expect(f.targetOf(1, 2)).toMatchObject({ graph: "plan", from: "r1", to: "r2" });
    expect(f.targetOf(2, 1)).toBeNull();
  });

  it("行の安定 ID の無い端・箱でない端の線は矢印にしない", () => {
    const g = pgraph([planEdge("e1", "planned", "op1", "plain"), planEdge("e2", "planned", "op1", "op3")]);
    g.steps.push(pstep("op4", "ID なし", undefined, null));
    g.edges.push(planEdge("e3", "planned", "op1", "op4"));
    expect(buildPlanPaperFlow(g).edges).toEqual([{ from: 1, to: 3 }]);
  });

  it("boxTarget: 工程ノートがあれば note、無ければ row（表のブロックと行の名前）", () => {
    const f = buildPlanPaperFlow(pgraph([]));
    expect(f.boxTarget(1)).toEqual({ kind: "note", noteId: "n1", title: "混合", tableBlockId: "tbl1", rowName: "混合" });
    expect(f.boxTarget(2)).toEqual({ kind: "row", tableBlockId: "tbl1", rowName: "焼成" });
    expect(f.boxTarget(4)).toBeNull();
    expect(f.boxTarget(0)).toBeNull();
  });

  it("boxTarget: ゴミ箱・アーカイブ・同名の行は、工程ノートではなく計画ノートの表（row）にする", () => {
    const g = pgraph([]);
    g.steps[0].noteRef = { ...g.steps[0].noteRef!, state: "trashed" };
    expect(buildPlanPaperFlow(g).boxTarget(1)).toEqual({ kind: "row", tableBlockId: "tbl1", rowName: "混合" });
  });

  it("boxKeys: 箱ごとの行の安定 ID（無ければノード id）。並びが変わっても、保存時にキーで突き合わせられる", () => {
    const f = buildPlanPaperFlow(pgraph([]));
    expect(f.boxKeys).toEqual(f.boxes!.map((_, i) => f.boxKeys![i]));
    expect(new Set(f.boxKeys).size).toBe(f.boxKeys!.length);
    expect(buildPaperFlow(graph([edge("o1", "orderOnly", "s1", "s2")]), steps).boxKeys).toBeNull();
  });

  it("ステップの図の buildPaperFlow は boxes: null・boxTarget は常に null", () => {
    const f = buildPaperFlow(graph([edge("o1", "orderOnly", "s1", "s2")]), steps);
    expect(f.boxes).toBeNull();
    expect(f.boxTarget(1)).toBeNull();
  });
});
