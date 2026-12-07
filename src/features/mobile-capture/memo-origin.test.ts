import { describe, expect, it } from "vitest";
import type { CaptureEntry } from "./capture-store";
import { countMemoOrigins, filterByMemoOrigin, memoOrigins } from "./memo-origin";

const m = (x: Partial<CaptureEntry> & { id: string }) => x;

const free = m({ id: "a" });
const onNote = m({ id: "b", sourceNote: { fileId: "n1" } });
const onEdge = m({ id: "c", sourceNote: { fileId: "n1" }, sourceEdge: { graph: "steps" as const, from: "x", to: "y" } });
const onMaterial = m({ id: "d", sourceAsset: { fileId: "m1", type: "pdf" as const } });
const onMaterialBlock = m({ id: "e", sourceAsset: { fileId: "m2", type: "image" as const }, sourceNote: { fileId: "n1", blockId: "b1" } });
const paper = m({
  id: "f",
  sourceNote: { fileId: "n1", blockId: "s1" },
  generatedBy: { activity: "paper-read" as const, sourceFileId: "photo", model: "m" },
});

describe("memoOrigins", () => {
  it("付け先の無いメモは none", () => {
    expect(memoOrigins(free)).toEqual(["none"]);
  });
  it("ノート・線に付けたメモは note", () => {
    expect(memoOrigins(onNote)).toEqual(["note"]);
    expect(memoOrigins(onEdge)).toEqual(["note"]);
  });
  it("素材ブロックのメモは note と material の両方", () => {
    expect(memoOrigins(onMaterial)).toEqual(["material"]);
    expect(memoOrigins(onMaterialBlock)).toEqual(["note", "material"]);
  });
  it("紙から読んだメモは、ノートに付いていても paper だけ", () => {
    expect(memoOrigins(paper)).toEqual(["paper"]);
  });
});

describe("filterByMemoOrigin", () => {
  const all = [free, onNote, onEdge, onMaterial, onMaterialBlock, paper];
  it("何も選ばなければそのまま", () => {
    expect(filterByMemoOrigin(all, [])).toBe(all);
  });
  it("選んだ分類のどれかに当たるものを残す（OR）", () => {
    expect(filterByMemoOrigin(all, ["paper"]).map((c) => c.id)).toEqual(["f"]);
    expect(filterByMemoOrigin(all, ["none", "material"]).map((c) => c.id)).toEqual(["a", "d", "e"]);
    expect(filterByMemoOrigin(all, ["note"]).map((c) => c.id)).toEqual(["b", "c", "e"]);
  });
  it("件数は分類ごと（素材ブロックのメモは両方に数える）", () => {
    const counts = countMemoOrigins(all);
    expect(Object.fromEntries(counts)).toEqual({ none: 1, note: 3, material: 2, paper: 1 });
  });
});
