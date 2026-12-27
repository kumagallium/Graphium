import { describe, expect, it } from "vitest";
import { repairCaptureIndex } from "./capture-shape";

const memo = {
  id: "cap_1",
  text: "m",
  createdAt: "2026-01-01T00:00:00Z",
  usedIn: [{ noteId: "n", noteTitle: "t", insertedAt: "i" }],
  sourceAsset: { fileId: "f", type: "pdf", pageNumber: 2, quote: { exact: "q" } },
  noteContexts: ["x"],
  futureField: 1,
};

describe("repairCaptureIndex", () => {
  it("正しい索引は 1 文字も変えない（知らない欄も残す）", () => {
    const index = { version: 1, updatedAt: "u", captures: [memo] };
    const before = JSON.stringify(index);
    expect(JSON.stringify(repairCaptureIndex(structuredClone(index)))).toBe(before);
  });

  it.each([5, "", null, { a: 1 }])("captures が %j でも配列になる", (captures) => {
    expect(repairCaptureIndex({ version: 1, updatedAt: "u", captures })?.captures).toEqual([]);
  });

  it("型の合わない欄と要素を直す", () => {
    const out = repairCaptureIndex({
      version: 1,
      updatedAt: "u",
      captures: [null, {}, { ...memo, text: { a: 1 }, noteContexts: [5], usedIn: [5] }],
    })!;
    expect(out.captures).toHaveLength(1);
    expect(out.captures[0]).toMatchObject({ text: "", noteContexts: [], usedIn: [] });
  });
});
