// スラッシュメニューの知見・洞察の引用を、AI 未登録の最初の状態で出さないことの回帰ガード
import { describe, it, expect } from "vitest";
import { citeKindsToShow, getCiteSlashMenuItems } from "./slash-menu-items";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";

function entry(over: Partial<NoteIndexEntry>): NoteIndexEntry {
  return {
    noteId: Math.random().toString(36).slice(2),
    title: "t",
    modifiedAt: "2026-12-07T00:00:00.000Z",
    ...over,
  } as NoteIndexEntry;
}

function index(notes: NoteIndexEntry[]): GraphiumIndex {
  return { version: 1, updatedAt: "2026-12-07T00:00:00.000Z", notes };
}

const NONE: ReadonlySet<string> = new Set();

describe("citeKindsToShow", () => {
  it("使わない設定の種別は、AI や既存ページがあっても出さない", () => {
    const idx = index([
      entry({ source: "ai", wikiKind: "claim" } as Partial<NoteIndexEntry>),
      entry({ source: "ai", wikiKind: "atom" } as Partial<NoteIndexEntry>),
    ]);
    expect(citeKindsToShow(idx, true, new Set(["claim", "atom"]))).toEqual([]);
    expect(citeKindsToShow(idx, false, new Set(["atom"]))).toEqual(["claims"]);
  });

  it("AI が使えるなら引用先が無くても両方出す", () => {
    expect(citeKindsToShow(index([]), true, NONE)).toEqual(["claims", "insights"]);
    expect(citeKindsToShow(null, true, NONE)).toEqual(["claims", "insights"]);
  });

  it("AI 未登録で知見・洞察が無ければ出さない", () => {
    expect(citeKindsToShow(index([entry({ source: "human" } as Partial<NoteIndexEntry>)]), false)).toEqual([]);
    expect(citeKindsToShow(null, false)).toEqual([]);
  });

  it("AI 未登録でも、引用できる既存ページがある種類だけは出す", () => {
    const idx = index([entry({ source: "ai", wikiKind: "claim" } as Partial<NoteIndexEntry>)]);
    expect(citeKindsToShow(idx, false, NONE)).toEqual(["claims"]);
  });

  it("ゴミ箱・アーカイブのページは数えない", () => {
    const idx = index([
      entry({ source: "ai", wikiKind: "claim", deletedAt: "2026-12-01T00:00:00.000Z" } as Partial<NoteIndexEntry>),
      entry({ source: "ai", wikiKind: "atom", archivedAt: "2026-12-01T00:00:00.000Z" } as Partial<NoteIndexEntry>),
    ]);
    expect(citeKindsToShow(idx, false, NONE)).toEqual([]);
  });
});

describe("getCiteSlashMenuItems", () => {
  it("既定は知見・洞察の 2 つ", () => {
    expect(getCiteSlashMenuItems()).toHaveLength(2);
  });

  it("種類で絞れる（並びは知見 → 洞察のまま）", () => {
    expect(getCiteSlashMenuItems([])).toHaveLength(0);
    const only = getCiteSlashMenuItems(["insights"]);
    expect(only).toHaveLength(1);
    expect(only[0].aliases).toContain("insight");
  });
});
