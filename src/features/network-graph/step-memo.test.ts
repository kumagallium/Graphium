// buildStepMemoIndex（ステップのメモの集計）のテスト
import { describe, it, expect } from "vitest";
import { buildStepMemoIndex, buildPlanStepMemoIndex } from "./step-memo";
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

describe("buildPlanStepMemoIndex（工程の箱のメモ）", () => {
  const steps = [
    { id: "note:p1", noteRef: { noteId: "p1" } },
    { id: "note:p2", noteRef: { noteId: "p2" } },
    { id: "row:t:0", noteRef: { noteId: null } },
    { id: "plain" },
  ];
  const onNote = (id: string, fileId: string, createdAt: string, extra: Partial<CaptureEntry> = {}) =>
    memo(id, createdAt, { sourceNote: { fileId }, ...extra });

  it("工程ノートに付いたメモを箱ごとに、新しい順で集める", () => {
    const map = buildPlanStepMemoIndex(
      idx([
        onNote("a", "p1", "2026-12-01T00:00:00.000Z"),
        onNote("b", "p1", "2026-12-02T00:00:00.000Z"),
        onNote("c", "wiki:p2", "2026-12-01T00:00:00.000Z"),
      ]),
      steps,
    );
    expect(map.get("note:p1")?.map((c) => c.id)).toEqual(["b", "a"]);
    expect(map.get("note:p2")?.map((c) => c.id)).toEqual(["c"]);
  });

  it("アーカイブ・ゴミ箱・別ノートのメモは数えない", () => {
    const map = buildPlanStepMemoIndex(
      idx([
        onNote("arch", "p1", "2026-12-01T00:00:00.000Z", { archivedAt: "2026-12-02T00:00:00.000Z" }),
        onNote("trash", "p1", "2026-12-01T00:00:00.000Z", { deletedAt: "2026-12-02T00:00:00.000Z" }),
        onNote("other", "zzz", "2026-12-01T00:00:00.000Z"),
      ]),
      steps,
    );
    expect(map.size).toBe(0);
  });

  it("工程ノートの無い箱（未作成の行・noteRef なし）には載せない。captureIndex が無ければ空", () => {
    const map = buildPlanStepMemoIndex(idx([onNote("a", "", "2026-12-01T00:00:00.000Z")]), steps);
    expect(map.has("row:t:0")).toBe(false);
    expect(map.has("plain")).toBe(false);
    expect(buildPlanStepMemoIndex(null, steps).size).toBe(0);
  });
});
