import { describe, expect, it } from "vitest";
import {
  canRemoveEmptyLine,
  enclosingStepForStepBlocks,
  planNextStep,
  requestPreviousStep,
  takePreviousStep,
} from "./insert-step";

const p = (id: string) => ({ id, type: "paragraph", content: [], children: [] });
const h = (id: string) => ({ id, type: "heading", content: [], children: [] });
const step = (id: string, children: any[] = []) => ({ id, type: "step", content: [], children });

describe("planNextStep", () => {
  it("ステップの中では、同じ階層の直後に入れてつなぐ", () => {
    expect(planNextStep([step("s1", [p("a"), p("b")])], "a")).toEqual({ referenceId: "s1", previousStepId: "s1" });
  });
  it("ステップの題の上でも同じ", () => {
    expect(planNextStep([step("s1")], "s1")).toEqual({ referenceId: "s1", previousStepId: "s1" });
  });
  it("入れ子の中では、いちばん近いステップの直後", () => {
    expect(planNextStep([step("s1", [step("s2", [p("a")])])], "a")).toEqual({ referenceId: "s2", previousStepId: "s2" });
  });
  it("ステップの外では、手前のステップとつなぐ（間の段落はまたぐ）", () => {
    expect(planNextStep([step("s1"), p("a"), p("b")], "b")).toEqual({ referenceId: "b", previousStepId: "s1" });
  });
  it("見出しを挟んだら、つながない", () => {
    expect(planNextStep([step("s1"), h("h"), p("a")], "a")).toEqual({ referenceId: "a", previousStepId: null });
  });
  it("後ろにしかステップが無ければ、つながない", () => {
    expect(planNextStep([p("a"), step("s1")], "a")).toEqual({ referenceId: "a", previousStepId: null });
  });
});

describe("enclosingStepForStepBlocks", () => {
  const doc = [step("s1", [p("a"), step("s2", [p("b")])]), p("c")];
  it("ステップを含むブロックをステップの中で挿すときは、いちばん近いステップを返す", () => {
    expect(enclosingStepForStepBlocks(doc, "a", [step("n")])?.id).toBe("s1");
    expect(enclosingStepForStepBlocks(doc, "b", [step("n")])?.id).toBe("s2");
    expect(enclosingStepForStepBlocks(doc, "s1", [step("n")])?.id).toBe("s1");
  });
  it("子にステップを持つブロックも、ステップを含むものとして扱う", () => {
    expect(enclosingStepForStepBlocks(doc, "a", [{ ...h("x"), children: [step("n")] }])?.id).toBe("s1");
  });
  it("ステップを含まないブロックと、ステップの外では null（その場に挿す）", () => {
    expect(enclosingStepForStepBlocks(doc, "a", [p("n"), h("m")])).toBeNull();
    expect(enclosingStepForStepBlocks(doc, "c", [step("n")])).toBeNull();
    expect(enclosingStepForStepBlocks(doc, "nowhere", [step("n")])).toBeNull();
  });
});

describe("canRemoveEmptyLine", () => {
  it("中身が空になる行・子のある行・ステップは残す", () => {
    expect(canRemoveEmptyLine([step("s1", [p("a")])], "a")).toBe(false);
    expect(canRemoveEmptyLine([step("s1", [p("a")])], "s1")).toBe(false);
    expect(canRemoveEmptyLine([{ ...p("a"), children: [p("b")] }], "a")).toBe(false);
  });
  it("ほかの行があれば片付ける", () => {
    expect(canRemoveEmptyLine([step("s1", [p("a"), p("b")])], "b")).toBe(true);
    expect(canRemoveEmptyLine([p("a")], "a")).toBe(true);
  });
});

it("預けた相手は 1 回だけ受け取れる", () => {
  requestPreviousStep("n", "s1");
  expect(takePreviousStep("n")).toBe("s1");
  expect(takePreviousStep("n")).toBeNull();
});
