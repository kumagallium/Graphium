// @vitest-environment jsdom
// つながりが 1 本も無い間は、全体グラフに点を全部出す（「まだノートがありません」にしない）

import { describe, expect, it } from "vitest";
import { countLinkedNodes, filterGlobalGraph, resolveIsolatedVisibility } from "./global-graph-view";
import type { NoteGraphData } from "./graph-builder";

describe("全体グラフの孤立した点", () => {
  it("つながりが 1 本も無ければ、設定がオフでも全部出す", () => {
    expect(resolveIsolatedVisibility(false, 0, 3)).toEqual({ show: true, forced: true });
  });

  it("つながりができたら設定どおり（既定は隠す）", () => {
    expect(resolveIsolatedVisibility(false, 2, 5)).toEqual({ show: false, forced: false });
    expect(resolveIsolatedVisibility(true, 2, 5)).toEqual({ show: true, forced: false });
  });

  it("ノートが 1 つも無ければ何も出さない", () => {
    expect(resolveIsolatedVisibility(false, 0, 0)).toEqual({ show: false, forced: false });
  });
});

describe("「つながりが 1 本も無い」の判定は、表示の絞り込みを掛ける前で行う", () => {
  const data = {
    nodes: [
      { id: "n1", title: "a", isCurrent: false, hop: 1 },
      { id: "n2", title: "b", isCurrent: false, hop: 1 },
      { id: "n3", title: "c", isCurrent: false, hop: 1 },
    ],
    edges: [{ source: "n1", target: "n2", relation: "reference" }],
  } as unknown as NoteGraphData;

  it("参照を隠して線が消えても、孤立を勝手に出さない", () => {
    const shownLinked = filterGlobalGraph(data, {
      visibleLayers: new Set(["source", "note", "crystal"]),
      hideReferences: true,
      hideIsolated: true,
    }).nodes.length;
    expect(shownLinked).toBe(0);
    expect(countLinkedNodes(data, false)).toBe(2);
    expect(resolveIsolatedVisibility(false, countLinkedNodes(data, false), 3)).toEqual({ show: false, forced: false });
  });
});
