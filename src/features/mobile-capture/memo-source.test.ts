import { beforeEach, describe, expect, it } from "vitest";
import { syncLocale } from "../../i18n";
import { memoSources, type MemoSourceLookup } from "./memo-source";

const lookup: MemoSourceLookup = {
  noteTitle: (id) => (id === "n1" ? "Sourdough trial" : undefined),
  asset: (id) => (id === "a1" ? { name: "bread.pdf", type: "pdf" } : undefined),
};

beforeEach(() => syncLocale("en"));

describe("memoSources", () => {
  it("付け先の無いメモは空", () => {
    expect(memoSources({}, lookup)).toEqual([]);
  });

  it("素材は今の名前とページで出す", () => {
    const sourceAsset = { fileId: "a1", type: "pdf" as const, pageNumber: 12 };
    expect(memoSources({ sourceAsset }, lookup)).toEqual([
      { kind: "asset", assetType: "pdf", label: "bread.pdf", page: 12, open: { asset: sourceAsset } },
    ]);
  });

  it("消えた素材は種類の名前で出し、押せない", () => {
    const [s] = memoSources({ sourceAsset: { fileId: "gone", type: "image" } }, lookup);
    expect(s.label).not.toBe("");
    expect(s.label).not.toContain("asset.type");
    expect(s.open).toBeUndefined();
  });

  it("ノートは保存時の写しより今の題を優先する", () => {
    expect(memoSources({ sourceNote: { fileId: "n1", title: "old" } }, lookup)).toEqual([
      { kind: "note", label: "Sourdough trial", open: { noteId: "n1" } },
    ]);
  });

  it("消えたノートは保存時の題で出し、押せない", () => {
    expect(memoSources({ sourceNote: { fileId: "gone", title: "old" } }, lookup)).toEqual([{ kind: "note", label: "old" }]);
  });

  it("段落は「ノート › 段落」", () => {
    const [s] = memoSources({ sourceNote: { fileId: "n1", blockId: "b", blockText: "Mix" } }, lookup);
    expect(s).toMatchObject({ kind: "block", label: "Sourdough trial › Mix" });
  });

  it("素材ブロックは素材が先、ノートが後", () => {
    const r = memoSources(
      { sourceAsset: { fileId: "a1", type: "pdf" }, sourceNote: { fileId: "n1", blockId: "b", blockText: "bread.pdf" } },
      lookup,
    );
    expect(r.map((s) => s.kind)).toEqual(["asset", "note"]);
  });

  it("つながりは「渡す側 → 受け取る側」が先、ノートが後", () => {
    const r = memoSources(
      { sourceNote: { fileId: "n1" }, sourceEdge: { graph: "steps", from: "x", to: "y", fromLabel: "Mix", toLabel: "Bake" } },
      lookup,
    );
    expect(r.map((s) => s.label)).toEqual(["Mix → Bake", "Sourdough trial"]);
  });
});
