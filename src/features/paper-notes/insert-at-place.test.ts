import { describe, it, expect, vi } from "vitest";
import { buildPaperOutline } from "./outline";
import { insertPaperNotes } from "./insert-at-place";

const para = (id: string, text: string) => ({ id, type: "paragraph", content: text ? [{ type: "text", text }] : [], children: [] });
const emptyPara = (id: string) => ({ id, type: "paragraph", content: [], children: [] });
const step = (id: string, children: any[]) => ({ id, type: "step", content: [{ type: "text", text: id }], children });

const mk = (document: any[]) => ({ document, updateBlock: vi.fn(), insertBlocks: vi.fn() });
const textOf = (call: any[]) => call[0][0].content[0].text;

// 行: 1 見出し s1 / 2 a / 3 b / 4 終わり s1 / 5 メモ(m) / 6 見出し s2 / 7 終わり s2
const base = () => [step("s1", [para("a", "A"), para("b", "B")]), para("m", "メモ"), step("s2", [])];

describe("insertPaperNotes", () => {
  it("place 0 は本文の先頭（最初のブロックの前）", () => {
    const doc = base();
    const ed = mk(doc);
    const r = insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 0, text: "先頭", recordId: "r1" }]);
    expect(r).toMatchObject({ inserted: 1, missing: 0 });
    expect(r.insertedBlocks).toEqual([{ id: ed.insertBlocks.mock.calls[0][0][0].id, recordId: "r1" }]);
    expect(ed.insertBlocks.mock.calls[0].slice(1)).toEqual(["s1", "before"]);
    expect(ed.insertBlocks.mock.calls[0][0][0]).toMatchObject({ type: "paragraph" });
  });

  it("block の行はそのブロックの後ろ（ステップの中・外とも）", () => {
    const doc = base();
    const ed = mk(doc);
    insertPaperNotes(ed, buildPaperOutline(doc), [
      { place: 2, text: "X", recordId: "r1" },
      { place: 5, text: "Y", recordId: "r2" },
    ]);
    expect(ed.insertBlocks.mock.calls.map((c) => c.slice(1))).toEqual([["a", "after"], ["m", "after"]]);
  });

  it("見出しの行はステップの中の先頭。子が無ければ children を作る", () => {
    const doc = base();
    const ed = mk(doc);
    insertPaperNotes(ed, buildPaperOutline(doc), [
      { place: 1, text: "S1 先頭", recordId: "r1" },
      { place: 6, text: "S2 先頭", recordId: "r2" },
    ]);
    expect(ed.insertBlocks.mock.calls[0].slice(1)).toEqual(["a", "before"]);
    expect(ed.updateBlock.mock.calls[0][0]).toBe("s2");
    expect(ed.updateBlock.mock.calls[0][1].children[0].content[0].text).toBe("S2 先頭");
  });

  it("ステップの終わりの行はステップの外のすぐ下", () => {
    const doc = base();
    const ed = mk(doc);
    insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 4, text: "外", recordId: "r1" }]);
    expect(ed.insertBlocks.mock.calls[0].slice(1)).toEqual(["s1", "after"]);
  });

  it("空の段落 1 つだけのステップは、見出し・その段落のどちらでも置き換える。置き換えは 1 回だけ", () => {
    for (const place of [1, 2]) {
      const doc = [step("s1", [emptyPara("e")])];
      const ed = mk(doc);
      const r = insertPaperNotes(ed, buildPaperOutline(doc), [
        { place, text: "A", recordId: "r1" },
        { place, text: "B", recordId: "r2" },
      ]);
      expect(r.insertedBlocks[0].id).toBe("e");
      expect(ed.updateBlock).toHaveBeenCalledTimes(1);
      expect(ed.updateBlock).toHaveBeenCalledWith("e", { content: [{ type: "text", text: "A", styles: {} }] });
      // 2 件目は 1 件目の後ろ
      expect(ed.insertBlocks.mock.calls[0].slice(1)).toEqual(["e", "after"]);
      expect(textOf(ed.insertBlocks.mock.calls[0])).toBe("B");
    }
  });

  it("リンクやメンションだけの段落は空とみなさず、置き換えない", () => {
    for (const content of [
      [{ type: "link", href: "https://example.com", content: [] }],
      [{ type: "mention", props: { noteId: "n1" } }],
    ]) {
      const doc = [step("s1", [{ id: "p", type: "paragraph", content, children: [] }])];
      const ed = mk(doc);
      insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 2, text: "A", recordId: "r1" }]);
      expect(ed.updateBlock).not.toHaveBeenCalled();
      expect(ed.insertBlocks.mock.calls[0].slice(1)).toEqual(["p", "after"]);
    }
  });

  it("同じ場所に複数あるときは、渡された順に、直前に足したブロックの後ろへ続ける", () => {
    const doc = base();
    const ed = mk(doc);
    const r = insertPaperNotes(ed, buildPaperOutline(doc), [
      { place: 2, text: "1", recordId: "r1" },
      { place: 2, text: "2", recordId: "r2" },
      { place: 2, text: "3", recordId: "r3" },
    ]);
    const calls = ed.insertBlocks.mock.calls;
    expect(calls[0][1]).toBe("a");
    expect(calls[1][1]).toBe(calls[0][0][0].id);
    expect(calls[2][1]).toBe(calls[1][0][0].id);
    expect(r.insertedBlocks.map((b) => b.recordId)).toEqual(["r1", "r2", "r3"]);
    expect(new Set(r.insertedBlocks.map((b) => b.id)).size).toBe(3);
  });

  it("入れる直前に探し、消えたブロックと範囲外の place は missing に数える", () => {
    const doc = base();
    const outline = buildPaperOutline(doc);
    const ed = mk(doc.filter((b) => b.id !== "m"));
    const r = insertPaperNotes(ed, outline, [
      { place: 5, text: "消えた", recordId: "r1" },
      { place: 99, text: "範囲外", recordId: "r2" },
      { place: 2, text: "ある", recordId: "r3" },
    ]);
    expect(r).toMatchObject({ inserted: 1, missing: 2 });
    expect(r.insertedBlocks.map((b) => b.recordId)).toEqual(["r3"]);
  });

  it("transact があれば全体を 1 回にまとめる。editor が無ければ全部 missing", () => {
    const doc = base();
    const ed = { ...mk(doc), transact: vi.fn((fn: () => void) => fn()) };
    insertPaperNotes(ed, buildPaperOutline(doc), [
      { place: 2, text: "x", recordId: "r1" },
      { place: 3, text: "y", recordId: "r2" },
    ]);
    expect(ed.transact).toHaveBeenCalledTimes(1);
    expect(ed.insertBlocks).toHaveBeenCalledTimes(2);
    expect(insertPaperNotes(null, [], [{ place: 0, text: "x", recordId: "r" }])).toMatchObject({ inserted: 0, missing: 1 });
  });

  it("本文が空なら参照なしでそのまま足す", () => {
    const ed = mk([]);
    const r = insertPaperNotes(ed, [], [{ place: 0, text: "x", recordId: "r1" }]);
    expect(r.inserted).toBe(1);
    expect(ed.insertBlocks.mock.calls[0][1]).toBeUndefined();
  });
});
