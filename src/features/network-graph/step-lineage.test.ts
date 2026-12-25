import { describe, expect, it } from "vitest";
import { buildStepLineage, flattenLineage } from "./step-lineage";
import type { ProcessIndexEntry } from "./process-index";
import type { GraphiumIndex } from "../navigation/index-file";

let day = 0;
const at = (n: number) => `2026-12-${String(n).padStart(2, "0")}T00:00:00.000Z`;
function proc(noteId: string, opts: { receives?: string[]; forkedFrom?: string; modified?: number } = {}): ProcessIndexEntry {
  return {
    noteId,
    title: noteId,
    sourceModifiedAt: at(opts.modified ?? 1),
    projectedAt: at(1),
    graph: { steps: [], entities: [], edges: [] },
    crossNoteLinks: (opts.receives ?? []).map((id) => ({ type: "informed_by", targetNoteId: id })),
    forkedFrom: opts.forkedFrom ? { noteId: opts.forkedFrom, title: "", forkedAt: at(1) } : undefined,
    summary: { stepCount: 1, materialCount: 0, toolCount: 0, outputCount: 0, branching: false },
  } as unknown as ProcessIndexEntry;
}
function index(notes: Record<string, { from?: string; plan?: boolean; deleted?: boolean }>): GraphiumIndex {
  day = 0;
  return {
    version: 1,
    updatedAt: at(1),
    notes: Object.entries(notes).map(([noteId, n]) => ({
      noteId,
      title: noteId,
      createdAt: at(++day),
      derivedFromNoteId: n.from,
      deletedAt: n.deleted ? at(1) : undefined,
      kind: n.plan ? "plan" : undefined,
    })),
  } as unknown as GraphiumIndex;
}
/** 「題」を段の数だけ字下げした形にする */
const shape = (groups: ReturnType<typeof buildStepLineage>) =>
  groups.map((g) => flattenLineage(g.root).map(({ node, depth }) => "  ".repeat(depth) + node.title));

describe("buildStepLineage", () => {
  it("続きを元の下に、作った順で並べる（枝分かれ・孫）", () => {
    const groups = buildStepLineage(
      [proc("XRD", { modified: 9 }), proc("焼成"), proc("粉砕", { modified: 5 }), proc("合成")],
      index({ 合成: {}, 粉砕: { from: "合成" }, 焼成: { from: "合成" }, XRD: { from: "焼成" } }),
    );
    expect(shape(groups)).toEqual([["合成", "  粉砕", "  焼成", "    XRD"]]);
    expect(groups[0]).toMatchObject({ noteCount: 4, stepCount: 4, modifiedAt: at(9) });
  });

  it("計画の下に行のノートを置き、受け渡しがあれば受け取る元の下に置く", () => {
    const groups = buildStepLineage(
      [proc("工程1"), proc("工程2", { receives: ["工程1"] }), proc("工程3")],
      index({ 計画: { plan: true }, 工程1: { from: "計画" }, 工程2: { from: "計画" }, 工程3: { from: "計画" } }),
    );
    expect(shape(groups)).toEqual([["計画", "  工程1", "    工程2", "  工程3"]]);
    // 計画にはステップが無いので数えない
    expect(groups[0].noteCount).toBe(3);
  });

  it("ステップの無いふつうのノートでは束ねないが、間に挟まるだけなら上へつなぐ", () => {
    const groups = buildStepLineage(
      [proc("A"), proc("B"), proc("C")],
      index({ テーマ: {}, A: { from: "テーマ" }, B: { from: "テーマ" }, メモ: { from: "A" }, C: { from: "メモ" } }),
    );
    expect(shape(groups)).toEqual([["A", "  C"], ["B"]]);
  });

  it("受け取る元が 2 つ以上・コピー・ゴミ箱の元では、下に入れない", () => {
    expect(
      shape(
        buildStepLineage(
          [proc("A"), proc("B"), proc("混合", { receives: ["A", "B"] }), proc("写し", { forkedFrom: "A" }), proc("子")],
          index({ A: {}, B: {}, 混合: {}, 写し: { from: "A" }, 捨てた: { deleted: true }, 子: { from: "捨てた" } }),
        ),
      ),
    ).toEqual([["A"], ["B"], ["混合"], ["写し"], ["子"]]);
  });

  it("互いに受け取り合う・派生が輪になっていても、どのノートも 1 回ずつ出る", () => {
    const received = buildStepLineage([proc("A", { receives: ["B"] }), proc("B", { receives: ["A"] })], index({ A: {}, B: {} }));
    expect(shape(received).flat().map((s) => s.trim()).sort()).toEqual(["A", "B"]);
    const derived = buildStepLineage([proc("A"), proc("B")], index({ A: { from: "B" }, B: { from: "A" } }));
    expect(shape(derived).flat().map((s) => s.trim()).sort()).toEqual(["A", "B"]);
  });

  it("続きが 2 万枚 1 列に並んでいても、落ちずに順に並ぶ", () => {
    const ids = Array.from({ length: 20_000 }, (_, i) => `n${i}`);
    const notes = Object.fromEntries(ids.map((id, i) => [id, { from: ids[i - 1] }]));
    const groups = buildStepLineage([...ids].reverse().map((id) => proc(id)), index(notes));
    expect(groups).toHaveLength(1);
    const rows = flattenLineage(groups[0].root);
    expect(rows.map((row) => row.node.noteId)).toEqual(ids);
    expect(rows[rows.length - 1].depth).toBe(ids.length - 1);
  });

  it("ノートの索引がまだ無くても、受け渡しだけでまとめる", () => {
    expect(shape(buildStepLineage([proc("A"), proc("B", { receives: ["A"] })], null))).toEqual([["A", "  B"]]);
  });
});
