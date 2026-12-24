import { describe, expect, it } from "vitest";
import { orderQuoteDestinations } from "./quote-destinations";

const n = (noteId: string, modifiedAt: string, extra: Record<string, unknown> = {}) => ({ noteId, title: noteId, modifiedAt, ...extra }) as any;

describe("orderQuoteDestinations", () => {
  const all = [
    n("a", "2026-01-03"),
    n("b", "2026-01-02"),
    n("c", "2026-01-01"),
    n("wiki", "2026-02-01", { source: "ai", wikiKind: "topic" }),
    n("gone", "2026-02-01", { deletedAt: "x" }),
    n("old", "2026-02-01", { archivedAt: "x" }),
  ];

  it("直近に開いたノートが先頭で既定。残りは更新順。自分のノートだけ", () => {
    const r = orderQuoteDestinations(all, ["c"]);
    expect(r.notes.map((x) => x.noteId)).toEqual(["c", "a", "b"]);
    expect(r.defaultId).toBe("c");
  });

  it("横に開いているノートがあれば、それを既定にする", () => {
    expect(orderQuoteDestinations(all, ["c"], "b").defaultId).toBe("b");
  });
});
