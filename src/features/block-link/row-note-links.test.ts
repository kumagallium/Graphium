import { describe, expect, it } from "vitest";
import type { NoteLink } from "../../lib/document-types";
import { initialNoteLinks, withRowNoteLinks, type RowNoteLinkSource } from "./row-note-links";

const nl = (targetNoteId: string, sourceBlockId = "b0"): NoteLink => ({ targetNoteId, sourceBlockId, type: "derived_from" });
const never = () => false;

describe("withRowNoteLinks: 表の行に紐付いたノートを noteLinks へ足す", () => {
  it("足りない相手を、表のブロックを元にした派生の線として、表・行の順に末尾へ足す", () => {
    const links = [nl("a")];
    const tables: RowNoteLinkSource[] = [
      ["t1", { noteLinks: { "@A": "a", B: "b" } }],
      ["t2", { noteLinks: { C: "c" } }],
    ];
    const r = withRowNoteLinks(links, tables, never);
    expect(r.added).toBe(true);
    expect(r.noteLinks).toEqual([nl("a"), nl("b", "t1"), nl("c", "t2")]);
  });

  it("受け取った配列は書き換えない（読み込み済みの文書の配列を伸ばさない）", () => {
    const links = Object.freeze([nl("a")]) as ReadonlyArray<NoteLink>;
    const before = JSON.stringify(links);
    const r = withRowNoteLinks(links, [["t1", { noteLinks: { B: "b", C: "c" } }]], never);
    expect(r.noteLinks).not.toBe(links);
    expect(r.noteLinks.length).toBe(3);
    expect(links.length).toBe(1);
    expect(JSON.stringify(links)).toBe(before);
  });

  it("足すものが無ければ、受け取った配列そのものを返す", () => {
    const links = [nl("a"), nl("b")];
    const r = withRowNoteLinks(links, [["t1", { noteLinks: { A: "a", B: "b" } }], ["t2", {}]], never);
    expect(r.added).toBe(false);
    expect(r.noteLinks).toBe(links);
    expect(withRowNoteLinks(links, [], never).noteLinks).toBe(links);
  });

  it("同じ相手が複数の行・複数の表にあっても 1 本だけ（最初に出た表が元）", () => {
    const r = withRowNoteLinks([], [["t1", { noteLinks: { X: "x", Y: "x" } }], ["t2", { noteLinks: { Z: "x" } }]], never);
    expect(r.noteLinks).toEqual([nl("x", "t1")]);
  });

  it("Knowledge に紐付けた行は足さない", () => {
    const r = withRowNoteLinks([], [["t1", { noteLinks: { K: "wiki-1", N: "n" } }]], (id) => id === "wiki-1");
    expect(r.noteLinks).toEqual([nl("n", "t1")]);
    const none = withRowNoteLinks([], [["t1", { noteLinks: { K: "wiki-1" } }]], (id) => id === "wiki-1");
    expect(none.added).toBe(false);
  });

  it("noteLinks が空でも足す（noteLinks を持たないノート・空配列のノート）", () => {
    const empty: NoteLink[] = [];
    const r = withRowNoteLinks(empty, [["t1", { noteLinks: { A: "a" } }]], never);
    expect(r.noteLinks).toEqual([nl("a", "t1")]);
    expect(empty.length).toBe(0);
  });

  it("前の書き方（その場の push）と同じ並び・同じ中身になる", () => {
    const legacy = (existing: NoteLink[], tables: RowNoteLinkSource[], isK: (id: string) => boolean) => {
      const out = [...existing];
      for (const [blockId, meta] of tables) {
        for (const noteId of Object.values(meta.noteLinks ?? {})) {
          if (isK(noteId)) continue;
          if (!out.some((l) => l.targetNoteId === noteId)) out.push({ targetNoteId: noteId, sourceBlockId: blockId, type: "derived_from" });
        }
      }
      return out;
    };
    let seed = 42;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const ids = ["a", "b", "c", "d", "wiki-1", "wiki-2", ""];
    for (let i = 0; i < 2_000; i++) {
      const existing = Array.from({ length: Math.floor(rnd() * 4) }, () => nl(ids[Math.floor(rnd() * ids.length)], "e"));
      const tables: RowNoteLinkSource[] = Array.from({ length: Math.floor(rnd() * 3) }, (_, t) => [
        `t${t}`,
        rnd() < 0.2 ? {} : { noteLinks: Object.fromEntries(Array.from({ length: Math.floor(rnd() * 4) }, (_, k) => [`row${k}`, ids[Math.floor(rnd() * ids.length)]])) },
      ]);
      const isK = (id: string) => id.startsWith("wiki-");
      const snapshot = JSON.stringify(existing);
      expect(withRowNoteLinks(existing, tables, isK).noteLinks).toEqual(legacy(existing, tables, isK));
      expect(JSON.stringify(existing)).toBe(snapshot);
    }
  });
});

describe("initialNoteLinks: エディタが持つ noteLinks の初期値", () => {
  it("配列は写しを返す（別の配列・同じ中身・要素は同じオブジェクト）", () => {
    const links = [nl("a"), nl("b", "h1")];
    const got = initialNoteLinks(links);
    expect(got).not.toBe(links);
    expect(got).toEqual(links);
    expect(got[0]).toBe(links[0]);
    got.push(nl("c"));
    expect(links.length).toBe(2);
  });

  it("空配列も写し（空のまま。元の配列を伸ばさない）", () => {
    const empty: NoteLink[] = [];
    const got = initialNoteLinks(empty);
    expect(got).not.toBe(empty);
    expect(got).toEqual([]);
  });

  it("無い（undefined・null）は空の配列", () => {
    expect(initialNoteLinks(undefined)).toEqual([]);
    expect(initialNoteLinks(null)).toEqual([]);
  });

  it("配列でない値（壊れた文書）は、前の書き方（value ?? []）と同じ値をそのまま返し、投げない", () => {
    for (const bad of [5, 0, true, false, "abc", "", {}, { length: 2 }]) {
      const legacy = (bad as unknown) ?? [];
      expect(() => initialNoteLinks(bad)).not.toThrow();
      expect(initialNoteLinks(bad)).toBe(legacy);
    }
  });

  it("写しに対して復元で足しても、開いた文書の配列は変わらない（共有していたときは伸びていた）", () => {
    const docLinks = [nl("a")];
    const held = initialNoteLinks(docLinks);
    const restored = withRowNoteLinks(held, [["t1", { noteLinks: { A: "a", B: "b" } }]], never);
    expect(restored.noteLinks.map((l) => l.targetNoteId)).toEqual(["a", "b"]);
    expect(docLinks).toEqual([nl("a")]);
    expect(held).toEqual([nl("a")]);
  });
});
