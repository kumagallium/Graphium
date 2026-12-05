// @vitest-environment jsdom
// 印刷用の工程の図のテスト
import { describe, it, expect } from "vitest";
import type { FlowGraphData } from "../network-graph/activity-graph-adapter";
import { printFlowModel, buildPrintFlowSvg, choosePrintFlow } from "./print-flow";

function graph(over: Partial<FlowGraphData> = {}): FlowGraphData {
  return {
    steps: [
      { id: "s1", name: "混合", params: [] },
      { id: "s2", name: "焼成", params: [] },
    ],
    entities: [
      { id: "e1", label: "粉末", kind: "material", attrs: [] },
      { id: "e2", label: "試料", kind: "output", attrs: [] },
    ],
    edges: [
      { id: "a", kind: "used", source: "e1", target: "s1" },
      { id: "b", kind: "orderOnly", source: "s1", target: "s2" },
      { id: "c", kind: "generates", source: "s2", target: "e2" },
    ],
    ...over,
  };
}

describe("printFlowModel", () => {
  it("step は 200×48、entity は高さ 30 で幅は下限 90 以上", () => {
    const { nodes } = printFlowModel(graph());
    const step = nodes.find((n) => n.id === "s1")!;
    expect([step.kind, step.width, step.height]).toEqual(["step", 200, 48]);
    const ent = nodes.find((n) => n.id === "e1")!;
    expect(ent.height).toBe(30);
    expect(ent.width).toBe(90);
  });

  it("長いラベルは「…」で切り、entity の幅は上限 190", () => {
    const long = "とても長い材料の名前".repeat(5);
    const { nodes } = printFlowModel(
      graph({ entities: [{ id: "e1", label: long, kind: "tool", attrs: [] }] }),
    );
    const ent = nodes.find((n) => n.id === "e1")!;
    expect(ent.width).toBe(190);
    expect(ent.label.endsWith("…")).toBe(true);
    expect(ent.label.length).toBeLessThan(long.length);
  });

  it("externalOrigin の step は external が立つ", () => {
    const g = graph();
    g.steps[0].externalOrigin = {
      noteId: "n",
      noteTitle: "t",
      stepId: "x",
      stepTitle: "y",
      outputLabel: "o",
      broken: false,
    };
    const { nodes } = printFlowModel(g);
    expect(nodes.find((n) => n.id === "s1")!.external).toBe(true);
    expect(nodes.find((n) => n.id === "s2")!.external).toBeUndefined();
  });

  it("両端のノードが無い線は捨てる", () => {
    const g = graph();
    g.edges.push({ id: "x", kind: "used", source: "none", target: "s1" });
    const { edges } = printFlowModel(g);
    expect(edges.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});

describe("buildPrintFlowSvg", () => {
  it("steps が 0 なら null", async () => {
    expect(await buildPrintFlowSvg(graph({ steps: [] }))).toBeNull();
  });

  it("step・entity・線を描く", async () => {
    const svg = (await buildPrintFlowSvg(graph()))!;
    expect(svg.querySelectorAll("g[data-kind='step']").length).toBe(2);
    expect(svg.querySelectorAll("g[data-kind='material'], g[data-kind='output']").length).toBe(2);
    expect(svg.querySelectorAll("g[data-layer='edges'] path").length).toBe(3);
    expect(svg.querySelector("marker")).not.toBeNull();
  });

  it("ラベルは textContent で入り、タグは要素にならない", async () => {
    const svg = (await buildPrintFlowSvg(
      graph({ steps: [{ id: "s1", name: "<script>alert(1)</script>", params: [] }], edges: [] }),
    ))!;
    expect(svg.querySelector("script")).toBeNull();
    expect(svg.querySelector("text")!.textContent).toContain("<script>");
  });

  it("width/height が上限に収まり、拡大は 1.25 倍まで", async () => {
    const many = graph();
    for (let i = 0; i < 30; i++) {
      many.steps.push({ id: `t${i}`, name: `工程${i}`, params: [] });
      many.edges.push({ id: `o${i}`, kind: "orderOnly", source: i === 0 ? "s2" : `t${i - 1}`, target: `t${i}` });
    }
    const svg = (await buildPrintFlowSvg(many, { maxWidth: 680, maxHeight: 880 }))!;
    expect(Number(svg.getAttribute("width"))).toBeLessThanOrEqual(680);
    expect(Number(svg.getAttribute("height"))).toBeLessThanOrEqual(880);

    const small = (await buildPrintFlowSvg(graph({ entities: [], edges: [] }), { maxWidth: 5000, maxHeight: 5000 }))!;
    const vb = small.getAttribute("viewBox")!.split(" ").map(Number);
    expect(Number(small.getAttribute("width"))).toBeLessThanOrEqual(vb[2] * 1.25 + 0.01);
  });
});

// 計画ノートの工程グラフ（noteRef の箱・planned の線）
function planGraph(): FlowGraphData {
  const ref = (id: string) => ({ noteId: id, tableBlockId: "t", rowIndex: 0 });
  return {
    steps: [
      { id: "note:a", name: "混合", params: [], noteRef: ref("a") },
      { id: "note:b", name: "焼成", params: [], noteRef: ref("b") },
    ],
    entities: [],
    edges: [{ id: "p", kind: "planned", source: "note:a", target: "note:b" }],
  } as FlowGraphData;
}

describe("計画ノートの工程グラフを描く", () => {
  it("noteRef の箱を題つきで描き、planned の線は灰色の点線", async () => {
    const svg = (await buildPrintFlowSvg(planGraph()))!;
    expect(svg.querySelectorAll("g[data-kind='step']").length).toBe(2);
    expect(svg.textContent).toContain("混合");
    const path = svg.querySelector("g[data-layer='edges'] path")!;
    expect(path.getAttribute("stroke-dasharray")).toBeTruthy();
    expect(path.getAttribute("stroke")).toBe("#9a9a9a");
  });
});

describe("choosePrintFlow", () => {
  it("描ける工程グラフがあればステップの図より優先し、ステップの図は作らない", () => {
    let called = false;
    const r = choosePrintFlow(planGraph(), () => {
      called = true;
      return graph();
    });
    expect(r?.kind).toBe("plan");
    expect(called).toBe(false);
  });

  it("工程グラフが無い・線が無いときはステップの図", () => {
    expect(choosePrintFlow(null, () => graph())?.kind).toBe("steps");
    expect(choosePrintFlow({ ...planGraph(), edges: [] }, () => graph())?.kind).toBe("steps");
  });

  it("どちらも描けなければ null（従来の PROV グラフへ）", () => {
    expect(choosePrintFlow(undefined, () => null)).toBeNull();
    expect(choosePrintFlow(null, () => graph({ edges: [] }))).toBeNull();
  });
});
