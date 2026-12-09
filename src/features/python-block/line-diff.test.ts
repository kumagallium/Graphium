import { describe, expect, it } from "vitest";
import { diffLines, foldDiff } from "./line-diff";

describe("diffLines", () => {
  it("同じなら全部 same", () => {
    expect(diffLines("a\nb", "a\nb").every((l) => l.kind === "same")).toBe(true);
  });
  it("足した行・消した行が出る", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });
  it("空から全部足す・全部消す", () => {
    expect(diffLines("", "a")).toEqual([{ kind: "add", text: "a" }]);
    expect(diffLines("a", "")).toEqual([{ kind: "del", text: "a" }]);
  });
  it("大きすぎる中身は塊で返し、固まらない", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
    const out = diffLines(a, b);
    expect(out.length).toBe(6000);
    expect(out[0].kind).toBe("del");
  });
});

describe("foldDiff", () => {
  it("変更の前後だけ残し、間は null", () => {
    const lines = diffLines(["1", "2", "3", "4", "5", "6", "7", "8"].join("\n"), ["1", "2", "3", "4", "5", "6", "7", "X"].join("\n"));
    const folded = foldDiff(lines, 1);
    expect(folded[0]).toBeNull();
    expect(folded.filter((l) => l?.kind === "add")).toHaveLength(1);
  });
  it("変更なしは空", () => {
    expect(foldDiff(diffLines("a", "a"))).toEqual([]);
  });
});
