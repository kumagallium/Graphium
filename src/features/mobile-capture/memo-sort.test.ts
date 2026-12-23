import { describe, expect, it } from "vitest";
import type { CaptureEntry } from "./capture-store";
import { initialMemoSortDirection, sortMemos } from "./memo-sort";

const memo = (id: string, day: number, extra: Partial<CaptureEntry> = {}): CaptureEntry => ({
  id,
  text: id,
  createdAt: `2026-01-0${day}T00:00:00.000Z`,
  ...extra,
});
const ids = (list: CaptureEntry[]) => list.map((m) => m.id).join("");

describe("sortMemos", () => {
  it("作成日で並べ、元の配列は変えない", () => {
    const list = [memo("a", 1), memo("c", 3), memo("b", 2)];
    expect(ids(sortMemos(list, "createdAt", "desc"))).toBe("cba");
    expect(ids(sortMemos(list, "createdAt", "asc"))).toBe("abc");
    expect(ids(list)).toBe("acb");
  });

  it("フォルダの無いメモは、向きに関係なく最後に置く", () => {
    const list = [memo("x", 5), memo("a", 1, { noteContexts: ["A"] }), memo("b", 2, { noteContexts: ["B"] })];
    expect(ids(sortMemos(list, "folder", "asc"))).toBe("abx");
    expect(ids(sortMemos(list, "folder", "desc"))).toBe("bax");
  });

  it("付け先は渡された名前で並べる", () => {
    const names: Record<string, string> = { a: "Z", b: "Y" };
    const list = [memo("a", 1), memo("x", 3), memo("b", 2)];
    expect(ids(sortMemos(list, "source", "asc", { sourceLabelOf: (m) => names[m.id] }))).toBe("bax");
  });

  it("件数が同じなら、向きに関係なく作成日の新しい順", () => {
    const usedIn = [{ noteId: "n", noteTitle: "n", insertedAt: "" }];
    const list = [memo("a", 1), memo("b", 2), memo("u", 1, { usedIn })];
    expect(ids(sortMemos(list, "usedIn", "desc"))).toBe("uba");
    expect(ids(sortMemos(list, "usedIn", "asc"))).toBe("bau");
  });

  it("文字の列は昇順、日付と件数は降順から始める", () => {
    expect(initialMemoSortDirection("text")).toBe("asc");
    expect(initialMemoSortDirection("createdAt")).toBe("desc");
    expect(initialMemoSortDirection("usedIn")).toBe("desc");
  });
});
