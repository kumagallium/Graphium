import { describe, expect, it } from "vitest";
import cytoscape from "cytoscape";
import { applyZoomStyle, HOVER_LABEL_SCREEN_PX } from "../network-graph/global-graph-stylesheet";
import {
  ASSET_GRAPH_DENSE_FROM,
  assetGraphLayoutParams,
  assetGraphStyle,
  assetSizeForZoom,
} from "./asset-graph-style";

const node = (id: string, extra: Record<string, unknown> = {}) => ({
  data: { id, label: id, fullLabel: `${id} の省かない題`, color: "#000", borderColor: "#000", shape: "diamond", size: 32, ...extra },
});

const make = () =>
  cytoscape({
    headless: true,
    styleEnabled: true,
    // 寸法の切り替えは 0.2 秒かけて動くので、テストでは切って終わりの値を読む
    style: [...assetGraphStyle, { selector: "node, edge", style: { "transition-duration": 0 } as any }],
    elements: [
      node("center"),
      node("a"),
      node("b"),
      { data: { id: "e1", source: "center", target: "a" } },
      { data: { id: "e2", source: "center", target: "b" } },
    ],
  });

describe("素材グラフの拡大に合わせた寸法", () => {
  it("等倍までは素の大きさ、拡大すると画面上の伸びを抑える", () => {
    expect(assetSizeForZoom(32, 0.4)).toBe(32);
    expect(assetSizeForZoom(32, 1)).toBe(32);
    const at3 = assetSizeForZoom(32, 3);
    expect(at3).toBeLessThan(32);
    // 画面上では少しだけ大きくなる（間隔は 3 倍に開くので、間が空く）
    expect(at3 * 3).toBeGreaterThan(32);
    expect(at3 * 3).toBeLessThan(32 * 1.5);
  });

  it("ズームを合わせると点と線が縮み、題は画面上でほとんど大きくならない", () => {
    const cy = make();
    const a = cy.getElementById("a");
    expect(a.numericStyle("width")).toBe(32);
    cy.zoom(3);
    applyZoomStyle(cy, "node, edge");
    expect(a.numericStyle("width")).toBeCloseTo(assetSizeForZoom(32, 3));
    expect(cy.getElementById("e1").numericStyle("width")).toBeCloseTo(assetSizeForZoom(1.5, 3));
    expect(a.numericStyle("font-size") * 3).toBeLessThan(11 * 1.5);
  });

  it("等倍より引いたときは今までどおりの大きさ", () => {
    const cy = make();
    cy.zoom(0.5);
    applyZoomStyle(cy, "node, edge");
    expect(cy.getElementById("a").numericStyle("width")).toBe(32);
    expect(cy.getElementById("a").numericStyle("font-size")).toBe(11);
  });
});

describe("素材グラフのホバー", () => {
  it("乗せた点は省かない題を、引いた状態でも読める大きさで出す", () => {
    const cy = make();
    cy.nodes().addClass("dense");
    cy.zoom(0.3);
    applyZoomStyle(cy, "node, edge");
    const a = cy.getElementById("a");
    expect(a.numericStyle("min-zoomed-font-size")).toBeGreaterThan(0);
    a.addClass("hover");
    expect(a.style("label")).toBe("a の省かない題");
    expect(a.numericStyle("font-size") * 0.3).toBeCloseTo(HOVER_LABEL_SCREEN_PX);
    expect(a.numericStyle("min-zoomed-font-size")).toBe(0);
  });

  it("周りの点と線は薄くなり、つながる線は濃くなる", () => {
    const cy = make();
    cy.elements().addClass("faded");
    const a = cy.getElementById("a");
    a.removeClass("faded").addClass("hover");
    a.neighborhood().removeClass("faded");
    a.connectedEdges().addClass("hover-connected");
    expect(cy.getElementById("b").numericStyle("opacity")).toBeLessThan(0.3);
    expect(cy.getElementById("e2").numericStyle("opacity")).toBeLessThan(0.3);
    expect(cy.getElementById("a").numericStyle("opacity")).toBe(1);
    expect(cy.getElementById("e1").numericStyle("opacity")).toBe(1);
  });

  it("点が少ないグラフは、引いても題を描く", () => {
    const cy = make();
    expect(cy.getElementById("a").numericStyle("min-zoomed-font-size")).toBe(0);
  });
});

describe("素材グラフの並べ方", () => {
  it("少ないうちは今までどおりの値", () => {
    expect(assetGraphLayoutParams(5)).toEqual({
      dense: false,
      nodeRepulsion: 5000,
      idealEdgeLength: 100,
      nodeSeparation: 60,
      nodeDimensionsIncludeLabels: false,
      minZoom: 0.3,
    });
    expect(assetGraphLayoutParams(ASSET_GRAPH_DENSE_FROM).dense).toBe(false);
  });

  it("多いほど中心からの距離を伸ばし、引ける下限を下げる", () => {
    const p335 = assetGraphLayoutParams(335);
    const p1000 = assetGraphLayoutParams(1001);
    expect(p335.dense).toBe(true);
    expect(p335.nodeDimensionsIncludeLabels).toBe(true);
    expect(p335.idealEdgeLength).toBeGreaterThan(300);
    expect(p1000.idealEdgeLength).toBeGreaterThan(p335.idealEdgeLength);
    expect(p1000.minZoom).toBeLessThan(p335.minZoom);
    expect(p1000.minZoom).toBeGreaterThanOrEqual(0.05);
  });
});
