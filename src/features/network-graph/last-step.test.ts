import { describe, expect, it } from "vitest";
import { findLastStepId } from "./activity-graph-editor";

const step = (id: string, children: any[] = []) => ({ id, type: "step", children });

describe("findLastStepId", () => {
  it("中のステップは数えない", () => {
    expect(findLastStepId([step("a"), step("b", [step("b1")])])).toBe("b");
  });
  it("ステップ以外のブロックの中にあるステップは数える", () => {
    expect(findLastStepId([step("a"), { id: "col", type: "columnList", children: [step("c")] }])).toBe("c");
  });
  it("ステップが無ければ null", () => {
    expect(findLastStepId([{ id: "p", type: "paragraph", children: [] }])).toBeNull();
  });
});
