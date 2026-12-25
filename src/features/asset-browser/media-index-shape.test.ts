import { describe, expect, it } from "vitest";
import { repairMediaIndex } from "./media-index-shape";

const entry = {
  fileId: "a",
  name: "a.png",
  type: "image",
  mimeType: "image/png",
  url: "file-media://a",
  thumbnailUrl: "",
  uploadedAt: "2026-01-01T00:00:00Z",
  usedIn: [{ noteId: "n", noteTitle: "t", blockId: "b" }],
  noteContexts: ["x"],
  futureField: { keep: true },
};

describe("repairMediaIndex", () => {
  it("正しい索引は 1 文字も変えない（知らない欄も残す）", () => {
    const index = { version: 16, updatedAt: "u", media: [entry] };
    const before = JSON.stringify(index);
    expect(JSON.stringify(repairMediaIndex(structuredClone(index)))).toBe(before);
  });

  it.each([5, "", null, { a: 1 }])("media が %j でも配列になる", (media) => {
    expect(repairMediaIndex({ version: 16, updatedAt: "u", media })?.media).toEqual([]);
  });

  it("型の合わない欄と要素を直す", () => {
    const out = repairMediaIndex({
      version: 16,
      updatedAt: 5,
      media: [null, 5, {}, { ...entry, name: { a: 1 }, usedIn: null, noteContexts: [5, "x"] }],
    })!;
    expect(out.updatedAt).toBe("");
    expect(out.media).toHaveLength(1);
    expect(out.media[0]).toMatchObject({ name: "", usedIn: [], noteContexts: ["x"] });
  });

  it("使用先: ノートを指せない要素は落とし、欠けた題とブロック id は空にする", () => {
    const usedIn = [
      null,
      "x",
      { a: 1 },
      { noteId: 5, noteTitle: "t", blockId: "b" },
      { noteId: { a: 1 }, noteTitle: "t", blockId: "b" },
      { noteId: "", noteTitle: "t", blockId: "b" },
      { noteId: "n1", noteTitle: true, blockId: 5 },
      { noteId: "n2" },
      { noteId: "n3", noteTitle: "題", blockId: "b3", future: 1 },
    ];
    const out = repairMediaIndex({ version: 16, updatedAt: "u", media: [{ ...entry, usedIn }] })!;
    expect(out.media[0].usedIn).toEqual([
      { noteId: "n1", noteTitle: "", blockId: "" },
      { noteId: "n2", noteTitle: "", blockId: "" },
      { noteId: "n3", noteTitle: "題", blockId: "b3", future: 1 },
    ]);
    // 読み手がそのまま文字列として使える
    for (const usage of out.media[0].usedIn) {
      expect(typeof usage.noteId.replace).toBe("function");
      expect(typeof usage.noteTitle.length).toBe("number");
    }
  });

  it("オブジェクトでなければ null", () => {
    expect(repairMediaIndex(5)).toBeNull();
    expect(repairMediaIndex(null)).toBeNull();
  });
});
