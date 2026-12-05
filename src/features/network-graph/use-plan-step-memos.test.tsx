// @vitest-environment jsdom
// usePlanStepMemos（工程の箱のメモ）のテスト
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { usePlanStepMemos } from "./use-plan-step-memos";
import type { FlowGraphData } from "./activity-graph-adapter";
import type { CaptureIndex } from "../mobile-capture";

const graph = {
  steps: [
    { id: "note:p1", name: "混合", params: [], noteRef: { noteId: "p1", tableBlockId: "t", rowIndex: 0 } },
    { id: "row:t:1", name: "焼成", params: [], noteRef: { noteId: null, tableBlockId: "t", rowIndex: 1 } },
  ],
  entities: [],
  edges: [],
} as unknown as FlowGraphData;

const captureIndex: CaptureIndex = {
  version: 1,
  updatedAt: "2026-12-05T00:00:00.000Z",
  captures: [
    { id: "m1", text: "x", createdAt: "2026-12-01T00:00:00.000Z", sourceNote: { fileId: "p1" } },
    { id: "m2", text: "y", createdAt: "2026-12-02T00:00:00.000Z", sourceNote: { fileId: "p1" } },
  ],
};

describe("usePlanStepMemos", () => {
  it("工程ノートのある箱は件数、ノートの無い箱は 0。forNoteRef で渡す", () => {
    const { result } = renderHook(() => usePlanStepMemos({ graph, captureIndex, onCreateMemoOnNote: async () => {} }), { wrapper: LocaleProvider });
    const m = result.current.stepMemos!;
    expect(m.forNoteRef).toBe(true);
    expect(m.count("note:p1")).toBe(2);
    expect(m.count("row:t:1")).toBe(0);
    expect(m.canWrite).toBe(true);
  });

  it("口（onCreateMemoOnNote）が無ければ読むだけ。captureIndex が無ければ stepMemos 自体を渡さない", () => {
    const ro = renderHook(() => usePlanStepMemos({ graph, captureIndex }), { wrapper: LocaleProvider });
    expect(ro.result.current.stepMemos?.canWrite).toBe(false);
    const none = renderHook(() => usePlanStepMemos({ graph, captureIndex: null }), { wrapper: LocaleProvider });
    expect(none.result.current.stepMemos).toBeUndefined();
  });
});
