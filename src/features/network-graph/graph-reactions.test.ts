import { describe, expect, it } from "vitest";
import cytoscape from "cytoscape";
import { applyReactionMarks, graphHasReactions, reactionTargetForGraphNode } from "./graph-reactions";

function makeCy() {
  return cytoscape({
    headless: true,
    elements: [
      { data: { id: "w1", isWiki: true } },
      { data: { id: "memo:m1" } },
      { data: { id: "n1" } },
      { data: { id: "hub" }, classes: "cluster-hub" },
      { data: { id: "e1", source: "w1", target: "memo:m1" } },
      { data: { id: "e2", source: "w1", target: "n1" } },
      { data: { id: "e3", source: "n1", target: "hub" }, classes: "cluster-edge" },
    ],
  });
}

describe("reactionTargetForGraphNode", () => {
  it("wiki ノードは wiki:<id>", () => {
    expect(reactionTargetForGraphNode("abc", true)).toBe("wiki:abc");
  });
  it("memo: はそのまま", () => {
    expect(reactionTargetForGraphNode("memo:x", false)).toBe("memo:x");
  });
  it("まとめノード・ノート・素材は対象外", () => {
    expect(reactionTargetForGraphNode("memos:x", false)).toBeNull();
    expect(reactionTargetForGraphNode("note1", false)).toBeNull();
    expect(reactionTargetForGraphNode("pdf:1", false)).toBeNull();
  });
});

describe("graphHasReactions", () => {
  it("付いたノードがあれば true", () => {
    const nodes = [{ id: "w1", isWiki: true }, { id: "n1" }];
    expect(graphHasReactions(nodes, { "wiki:w1": ["spark"] })).toBe(true);
    expect(graphHasReactions(nodes, {})).toBe(false);
    // ノートには付かないので、対象外のキーがあっても数えない
    expect(graphHasReactions(nodes, { "wiki:other": ["spark"] })).toBe(false);
  });
});

describe("applyReactionMarks", () => {
  it("付いている種類のクラスを付け、外し直せる", () => {
    const cy = makeCy();
    applyReactionMarks(cy, { "wiki:w1": ["convinced", "spark"], "memo:m1": ["spark"] }, { dimOthers: false });
    expect(cy.$id("w1").hasClass("reaction-convinced")).toBe(true);
    expect(cy.$id("w1").hasClass("reaction-spark")).toBe(true);
    expect(cy.$id("memo:m1").hasClass("reaction-spark")).toBe(true);
    expect(cy.$id("memo:m1").hasClass("reaction-convinced")).toBe(false);
    expect(cy.$id("n1").hasClass("reaction-dim")).toBe(false);
    // 外した後に掛け直すと印も外れる
    applyReactionMarks(cy, { "wiki:w1": ["spark"] }, { dimOthers: false });
    expect(cy.$id("w1").hasClass("reaction-convinced")).toBe(false);
    expect(cy.$id("memo:m1").hasClass("reaction-spark")).toBe(false);
  });

  it("dimOthers で、リアクションの無いノードと端が dim の線を引く", () => {
    const cy = makeCy();
    applyReactionMarks(cy, { "wiki:w1": ["spark"], "memo:m1": ["convinced"] }, { dimOthers: true });
    expect(cy.$id("w1").hasClass("reaction-dim")).toBe(false);
    expect(cy.$id("n1").hasClass("reaction-dim")).toBe(true);
    expect(cy.$id("e1").hasClass("reaction-dim")).toBe(false);
    expect(cy.$id("e2").hasClass("reaction-dim")).toBe(true);
  });

  it("dimOthers を切ると dim が外れる（ノードも線も）", () => {
    const cy = makeCy();
    applyReactionMarks(cy, { "wiki:w1": ["spark"] }, { dimOthers: true });
    expect(cy.$id("e2").hasClass("reaction-dim")).toBe(true);
    applyReactionMarks(cy, { "wiki:w1": ["spark"] }, { dimOthers: false });
    expect(cy.elements(".reaction-dim").length).toBe(0);
  });

  it("見えないダミーには触らない", () => {
    const cy = makeCy();
    applyReactionMarks(cy, {}, { dimOthers: true });
    expect(cy.$id("hub").hasClass("reaction-dim")).toBe(false);
    expect(cy.$id("e3").hasClass("reaction-dim")).toBe(false);
  });
});
