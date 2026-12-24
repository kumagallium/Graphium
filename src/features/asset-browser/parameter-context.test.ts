import { describe, expect, it } from "vitest";
import { buildParameterContexts, parameterContextKey } from "./parameter-context";
import type { ProcessIndex } from "../network-graph/process-index";

const index = {
  version: 1,
  updatedAt: "",
  processes: [
    {
      noteId: "n",
      graph: {
        steps: [{ id: "s1", name: "焼成", params: [{ label: "900 ℃", entityId: "p1" }, { label: "時間: 1 h" }] }],
        entities: [{ id: "e1", label: "NaCl", kind: "material", attrs: [{ label: "5 g", entityId: "p2" }] }],
        edges: [{ id: "x", kind: "used", source: "e1", target: "s1" }],
      },
    },
  ],
} as unknown as ProcessIndex;

describe("buildParameterContexts", () => {
  it("ステップに付いた値はステップ名、材料に付いた値は材料名とステップ名を引ける", () => {
    const map = buildParameterContexts(index);
    expect(map.get(parameterContextKey("n", "p1"))).toEqual({ step: "焼成" });
    expect(map.get(parameterContextKey("n", "p2"))).toEqual({ item: "NaCl", step: "焼成" });
    expect(map.size).toBe(2);
  });

  it("索引が無ければ空", () => {
    expect(buildParameterContexts(null).size).toBe(0);
  });
});
