import { describe, expect, it } from "vitest";
import { appendMemoQuoteToDoc } from "./append-quote-to-doc";

const doc = (blocks: any[]) => ({ title: "n", pages: [{ blocks }], modifiedAt: "2026-01-01T00:00:00Z" }) as any;
const entry = { id: "m1", text: "本文\n\n— paper.pdf · p.3", createdAt: "2026-01-01T00:00:00Z" } as any;

describe("appendMemoQuoteToDoc", () => {
  it("引用ブロックと紐づけを足し、末尾の空行は残す", () => {
    const empty = { id: "e", type: "paragraph", content: [], children: [] };
    const next = appendMemoQuoteToDoc(doc([empty]), entry, "q1")!;
    expect(next.pages[0].blocks.map((b: any) => b.id)).toEqual(["q1", "e"]);
    expect(next.pages[0].memoQuotes?.q1.captureId).toBe("m1");
    expect(next.modifiedAt).not.toBe("2026-01-01T00:00:00Z");
  });

  it("元の doc は変えない。空のメモ・ページ無しは null", () => {
    const original = doc([]);
    appendMemoQuoteToDoc(original, entry, "q1");
    expect(original.pages[0].blocks).toEqual([]);
    expect(appendMemoQuoteToDoc(doc([]), { ...entry, text: "" })).toBeNull();
    expect(appendMemoQuoteToDoc({ pages: [] } as any, entry)).toBeNull();
  });
});
