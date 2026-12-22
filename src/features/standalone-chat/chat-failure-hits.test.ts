// チャットが失敗したときに出す「同じ言葉で見つかった記録」の引き方を確かめる
import { describe, it, expect } from "vitest";
import { findChatFailureHits } from "./chat-failure-hits";
import type { NoteIndexEntry } from "../navigation/index-file";

function entry(over: Partial<NoteIndexEntry> & { noteId: string; title: string }): NoteIndexEntry {
  return {
    modifiedAt: "2026-12-18T10:00:00.000Z",
    createdAt: "2026-12-18T10:00:00.000Z",
    headings: [],
    labels: [],
    outgoingLinks: [],
    source: "human",
    ...over,
  } as NoteIndexEntry;
}

describe("findChatFailureHits", () => {
  it("ノートは素の id、ナレッジは wiki: 付きの id で返す（ピークで開くときの決まり）", () => {
    const notes = [
      entry({ noteId: "n1", title: "二次発酵の温度の比較" }),
      entry({ noteId: "w1", title: "二次発酵とは", source: "ai", wikiKind: "topic" }),
    ];
    const hits = findChatFailureHits("二次発酵", notes, new Set());
    expect(hits.map((h) => h.id)).toEqual(["n1", "wiki:w1"]);
  });

  it("使わない設定の種別のナレッジは出さない・空の問いは何も返さない・最大 3 件", () => {
    const notes = [
      entry({ noteId: "w1", title: "二次発酵とは", source: "ai", wikiKind: "topic" }),
      ...["a", "b", "c", "d"].map((id) => entry({ noteId: id, title: `二次発酵メモ ${id}` })),
    ];
    expect(findChatFailureHits("二次発酵", notes, new Set(["topic"])).some((h) => h.id === "wiki:w1")).toBe(false);
    expect(findChatFailureHits("  ", notes, new Set())).toEqual([]);
    expect(findChatFailureHits("二次発酵", notes, new Set())).toHaveLength(3);
  });
});
