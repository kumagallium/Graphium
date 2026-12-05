// buildStepMemoIndex（ステップのメモの集計）のテスト
import { describe, it, expect } from "vitest";
import { buildStepMemoIndex } from "./step-memo";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";

const memo = (id: string, createdAt: string, extra: Partial<CaptureEntry> = {}): CaptureEntry => ({
  id,
  text: id,
  createdAt,
  sourceNote: { fileId: "note1", blockId: "b1", blockText: "撹拌" },
  ...extra,
});
const idx = (captures: CaptureEntry[]): CaptureIndex => ({ version: 1, updatedAt: "2026-12-05T00:00:00.000Z", captures });

describe("buildStepMemoIndex", () => {
  it("このノートのブロックのメモを blockId ごとに、新しい順で集める", () => {
    const map = buildStepMemoIndex(
      idx([
        memo("old", "2026-12-01T00:00:00.000Z"),
        memo("new", "2026-12-03T00:00:00.000Z"),
        memo("other", "2026-12-02T00:00:00.000Z", { sourceNote: { fileId: "note1", blockId: "b2", blockText: "" } }),
      ]),
      "note1",
    );
    expect(map.get("b1")?.map((c) => c.id)).toEqual(["new", "old"]);
    expect(map.get("b2")?.map((c) => c.id)).toEqual(["other"]);
  });

  it("wiki: / skill: の接頭辞は外して比べる", () => {
    const map = buildStepMemoIndex(idx([memo("a", "2026-12-01T00:00:00.000Z")]), "wiki:note1");
    expect(map.get("b1")).toHaveLength(1);
    const map2 = buildStepMemoIndex(
      idx([memo("a", "2026-12-01T00:00:00.000Z", { sourceNote: { fileId: "skill:note1", blockId: "b1" } })]),
      "note1",
    );
    expect(map2.get("b1")).toHaveLength(1);
  });

  it("対象外: 別ノート・blockId なし・線のメモ・アーカイブ・ゴミ箱", () => {
    const map = buildStepMemoIndex(
      idx([
        memo("other-note", "2026-12-01T00:00:00.000Z", { sourceNote: { fileId: "note2", blockId: "b1" } }),
        memo("no-block", "2026-12-01T00:00:00.000Z", { sourceNote: { fileId: "note1" } }),
        memo("no-source", "2026-12-01T00:00:00.000Z", { sourceNote: undefined }),
        memo("edge", "2026-12-01T00:00:00.000Z", {
          sourceEdge: { graph: "steps", from: "b1", to: "b2", fromLabel: "a", toLabel: "b" },
        }),
        memo("archived", "2026-12-01T00:00:00.000Z", { archivedAt: "2026-12-02T00:00:00.000Z" }),
        memo("trashed", "2026-12-01T00:00:00.000Z", { deletedAt: "2026-12-02T00:00:00.000Z" }),
      ]),
      "note1",
    );
    expect(map.size).toBe(0);
  });

  it("captureIndex・noteFileId が無ければ空", () => {
    expect(buildStepMemoIndex(null, "note1").size).toBe(0);
    expect(buildStepMemoIndex(idx([memo("a", "2026-12-01T00:00:00.000Z")]), null).size).toBe(0);
  });
});
