// buildSavedForm は、ノートを開いた時点（基準を作る）と保存のたびに呼ばれる。
// 来歴の版の配列が欠けた形（外で作られたノート）で投げると、開けない・保存できない。
import { describe, it, expect } from "vitest";
import { buildSavedForm } from "./saved-form";
import type { GraphiumDocument } from "../../lib/document-types";

const doc = (documentProvenance: unknown, extra: Record<string, unknown> = {}): GraphiumDocument =>
  ({
    version: 6,
    title: "ノート",
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-01T00:00:00.000Z",
    pages: [{ id: "main", title: "ノート", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    documentProvenance,
    ...extra,
  }) as unknown as GraphiumDocument;

describe("buildSavedForm: 来歴の版の配列が欠けている", () => {
  it("revisions が無い・null・配列でない・来歴そのものが配列やプリミティブ: 投げず、来歴をそのまま比べる", () => {
    const shapes: unknown[] = [{}, { activities: [], agents: [] }, { revisions: null }, { revisions: "x" }, { revisions: { 0: 1 } }, [], [1], 5, "abc", true];
    const forms = shapes.map((p) => buildSavedForm(doc(p)));
    // 形が違えば、比べる文字列も違う（来歴をそのまま入れている）
    expect(new Set(forms).size).toBe(shapes.length);
    // modifiedAt だけの違いは、欠けた来歴でも同じ形
    for (const p of shapes) expect(buildSavedForm(doc(p, { modifiedAt: "2027-01-01T00:00:00.000Z" }))).toBe(buildSavedForm(doc(p)));
  });

  it("版の要素がオブジェクトでない: 投げず、その要素はそのまま。オブジェクトの要素からは driveRevisionId だけを除く", () => {
    const a = buildSavedForm(doc({ revisions: [null, 5, "x", { id: "rev_001", driveRevisionId: "d1", savedAt: "s" }], activities: [], agents: [] }));
    const b = buildSavedForm(doc({ revisions: [null, 5, "x", { id: "rev_001", driveRevisionId: "d2", savedAt: "s" }], activities: [], agents: [] }));
    const c = buildSavedForm(doc({ revisions: [null, 6, "x", { id: "rev_001", savedAt: "s" }], activities: [], agents: [] }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain("driveRevisionId");
  });

  it("アプリが書く形の来歴では、結果は前の書き方と同じ", () => {
    const provenance = {
      revisions: [
        { id: "rev_001", savedAt: "s1", summary: { blocksAdded: 1 }, contentHash: "h1", wasGeneratedBy: "edit_001", driveRevisionId: "d1" },
        { id: "rev_002", savedAt: "s2", summary: { blocksAdded: 0 }, contentHash: "h2", prevContentHash: "h1", wasDerivedFrom: "rev_001", wasGeneratedBy: "edit_002" },
      ],
      activities: [{ id: "edit_001", type: "human_edit", startedAt: "s1", endedAt: "s1", wasAssociatedWith: "agent_human" }],
      agents: [{ id: "agent_human", type: "human", label: "user" }],
    };
    const d = doc(provenance);
    // 前の書き方（revisions.map で driveRevisionId を除く）を、ここに写して比べる
    const { modifiedAt: _m, ...rest } = d as unknown as Record<string, unknown>;
    const legacy = {
      ...rest,
      documentProvenance: { ...provenance, revisions: provenance.revisions.map(({ driveRevisionId: _d, ...r }: Record<string, unknown>) => r) },
    };
    expect(JSON.parse(buildSavedForm(d))).toEqual(JSON.parse(JSON.stringify(legacy)));
    expect(buildSavedForm(doc(undefined))).toBe(buildSavedForm(doc(undefined, { modifiedAt: "x" })));
  });
});
