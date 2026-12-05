import { describe, it, expect, vi } from "vitest";
import { buildPaperOutline } from "./outline";
import { insertPaperNotes, verifyInserted } from "./insert-at-place";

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

// 表のセル。document を実際に更新するモック（updateBlock は引数を記録し、content を差し替える）
const tCell = (text: string, props: any = {}) => ({ type: "tableCell", props, content: text ? [{ type: "text", text, styles: {} }] : [] });
const aCell = (text: string) => (text ? [{ type: "text", text, styles: {} }] : []);
const tableBlock = (cell: (t: string) => any, rows: string[][], extra: any = {}) => ({
  id: "tb",
  type: "table",
  content: { type: "tableContent", columnWidths: [120, 80, 80], headerRows: 1, ...extra, rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
const mkLive = (document: any[]) => {
  const ed: any = {
    document,
    insertBlocks: vi.fn(),
    updateBlock: vi.fn((id: string, patch: any) => {
      const i = ed.document.findIndex((b: any) => b.id === id);
      ed.document[i] = { ...ed.document[i], ...patch };
    }),
    transact: vi.fn((fn: () => void) => fn()),
  };
  return ed;
};
const cellText = (c: any) => (Array.isArray(c) ? c : c.content).map((x: any) => x.text).join("");
const ROWS = [["材料", "計画", "実測"], ["水", "170", ""], ["塩", "", ""]];

describe("insertPaperNotes の表のセル", () => {
  // 行: 1 表
  it("空のセルに入る（id は表のブロック・cell が付く）。他のセルと columnWidths・headerRows は保たれる", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const ed = mkLive(doc);
    const r = insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }]);
    expect(r).toMatchObject({ inserted: 1, missing: 0 });
    expect(r.insertedBlocks).toEqual([{ id: "tb", recordId: "r1", cell: [2, 3], text: "172" }]);
    expect(verifyInserted(ed, r.insertedBlocks)).toEqual({ ok: r.insertedBlocks, lost: [] });
    expect(ed.insertBlocks).not.toHaveBeenCalled();
    const content = ed.document[0].content;
    expect(content.columnWidths).toEqual([120, 80, 80]);
    expect(content.headerRows).toBe(1);
    expect(content.rows.map((row: any) => row.cells.map(cellText))).toEqual([["材料", "計画", "実測"], ["水", "170", "172"], ["塩", "", ""]]);
    expect(content.rows[1].cells[2]).toMatchObject({ type: "tableCell", content: [{ type: "text", text: "172", styles: {} }] });
  });

  it("一覧のあとで上に行が増えたら、同じ中身の行へ入れる（添字のままにしない）", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const outline = buildPaperOutline(doc);
    // 並びを作ったあと、見出しのすぐ下に行が増えた
    const moved = [tableBlock(tCell, [ROWS[0], ["砂糖", "15", ""], ROWS[1], ROWS[2]])];
    const ed = mkLive(moved);
    const r = insertPaperNotes(ed, outline, [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }]);
    expect(r.insertedBlocks).toEqual([{ id: "tb", recordId: "r1", cell: [3, 3], text: "172" }]);
    expect(ed.document[0].content.rows.map((row: any) => row.cells.map(cellText))).toEqual([
      ["材料", "計画", "実測"],
      ["砂糖", "15", ""],
      ["水", "170", "172"],
      ["塩", "", ""],
    ]);
  });

  it("行の中身が変わって見つからない・見出しの行が変わった・結合セルができた表には入れず、表の下の段落にする", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const outline = buildPaperOutline(doc);
    const item = [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] as [number, number] }];
    for (const rows of [
      [ROWS[0], ["水", "175", ""], ROWS[2]],
      [["材料", "計画", "結果"], ROWS[1], ROWS[2]],
    ]) {
      const ed = mkLive([tableBlock(tCell, rows)]);
      const r = insertPaperNotes(ed, outline, item);
      expect(ed.updateBlock).not.toHaveBeenCalled();
      expect(r.insertedBlocks[0].cell).toBeUndefined();
      expect(textOf(ed.insertBlocks.mock.calls[0])).toBe("水, 実測: 172");
    }
    const merged = tableBlock(tCell, ROWS);
    merged.content.rows[1].cells[1].props = { colspan: 2 };
    const ed = mkLive([merged]);
    insertPaperNotes(ed, outline, item);
    expect(ed.updateBlock).not.toHaveBeenCalled();
  });

  it("保護された列・計算が書き込む列には入れず、表の下の段落にする", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const ed = mkLive(doc);
    const r = insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }], {
      lockedColumnNames: () => new Set(["実測"]),
    });
    expect(ed.updateBlock).not.toHaveBeenCalled();
    expect(r.insertedBlocks[0].cell).toBeUndefined();
    expect(textOf(ed.insertBlocks.mock.calls[0])).toBe("水, 実測: 172");
  });

  it("行と列の名前がすでに頭に付いている文には、重ねて付けない", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const ed = mkLive(doc);
    insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 1, text: "水, 計画: 訂正: 170 → 175", recordId: "r1", cell: [2, 2] }]);
    expect(textOf(ed.insertBlocks.mock.calls[0])).toBe("水, 計画: 訂正: 170 → 175");
  });

  it("verifyInserted: 文書に無い段落・文字が入っていないセルは lost に回す", () => {
    const doc = [tableBlock(tCell, ROWS), para("p1", "ある")];
    const blocks = [
      { id: "p1", recordId: "a" },
      { id: "gone", recordId: "b" },
      { id: "tb", recordId: "c", cell: [2, 3] as [number, number], text: "172" },
      { id: "tb", recordId: "d", cell: [2, 2] as [number, number], text: "170" },
    ];
    const v = verifyInserted({ document: doc }, blocks);
    expect(v.ok.map((b) => b.recordId)).toEqual(["a", "d"]);
    expect(v.lost.map((b) => b.recordId)).toEqual(["b", "c"]);
  });

  it("同じ表に 2 件は 1 回の updateBlock・1 回の transact", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const ed = mkLive(doc);
    const r = insertPaperNotes(ed, buildPaperOutline(doc), [
      { place: 1, text: "172", recordId: "r1", cell: [2, 3] },
      { place: 1, text: "5.1", recordId: "r2", cell: [3, 3] },
    ]);
    expect(r.inserted).toBe(2);
    expect(ed.updateBlock).toHaveBeenCalledTimes(1);
    expect(ed.transact).toHaveBeenCalledTimes(1);
    expect(ed.document[0].content.rows.map((row: any) => row.cells.map(cellText))).toEqual([["材料", "計画", "実測"], ["水", "170", "172"], ["塩", "", "5.1"]]);
  });

  it("旧 inline 配列形式のセルは配列のまま替える", () => {
    const doc = [tableBlock(aCell, ROWS)];
    const ed = mkLive(doc);
    insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }]);
    const cell = ed.document[0].content.rows[1].cells[2];
    expect(Array.isArray(cell)).toBe(true);
    expect(cell).toEqual([{ type: "text", text: "172", styles: {} }]);
  });

  it("空でなくなったセルは上書きせず、表のすぐ下に名前つきの段落", () => {
    const outlineDoc = [tableBlock(tCell, ROWS)];
    const outline = buildPaperOutline(outlineDoc);
    // 読んだあとに、利用者がそのセルへ書いた
    const live = [tableBlock(tCell, [ROWS[0], ["水", "170", "手で書いた"], ROWS[2]])];
    const ed = mkLive(live);
    const r = insertPaperNotes(ed, outline, [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }]);
    expect(ed.updateBlock).not.toHaveBeenCalled();
    expect(r.insertedBlocks).toHaveLength(1);
    expect(r.insertedBlocks[0].cell).toBeUndefined();
    const call = ed.insertBlocks.mock.calls[0];
    expect(call.slice(1)).toEqual(["tb", "after"]);
    const text = textOf(call);
    expect(text).toContain("水");
    expect(text).toContain("実測");
    expect(text).toContain("172");
    expect(cellText(ed.document[0].content.rows[1].cells[2])).toBe("手で書いた");
  });

  it("リンクなど text 以外の要素があるセルは空とみなさない", () => {
    const outline = buildPaperOutline([tableBlock(tCell, ROWS)]);
    const live = tableBlock(tCell, ROWS);
    live.content.rows[1].cells[2] = { type: "tableCell", props: {}, content: [{ type: "link", href: "x", content: [] }] };
    const ed = mkLive([live]);
    insertPaperNotes(ed, outline, [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }]);
    expect(ed.updateBlock).not.toHaveBeenCalled();
    expect(ed.insertBlocks).toHaveBeenCalledTimes(1);
  });

  it("行や列が減っていたら表の下に段落。入れられるセルだけは入る", () => {
    const outline = buildPaperOutline([tableBlock(tCell, ROWS)]);
    const ed = mkLive([tableBlock(tCell, ROWS.slice(0, 2))]);
    const r = insertPaperNotes(ed, outline, [
      { place: 1, text: "5.1", recordId: "r1", cell: [3, 3] },
      { place: 1, text: "172", recordId: "r2", cell: [2, 3] },
    ]);
    expect(r).toMatchObject({ inserted: 2, missing: 0 });
    expect(ed.insertBlocks).toHaveBeenCalledTimes(1);
    expect(textOf(ed.insertBlocks.mock.calls[0])).toContain("5.1");
    expect(ed.updateBlock).toHaveBeenCalledTimes(1);
    expect(r.insertedBlocks.map((b) => b.cell ?? null)).toEqual([null, [2, 3]]);
  });

  it("表が消えていたら missing", () => {
    const outline = buildPaperOutline([tableBlock(tCell, ROWS)]);
    const ed = mkLive([para("p", "x")]);
    const r = insertPaperNotes(ed, outline, [{ place: 1, text: "172", recordId: "r1", cell: [2, 3] }]);
    expect(r).toMatchObject({ inserted: 0, missing: 1 });
    expect(ed.updateBlock).not.toHaveBeenCalled();
    expect(ed.insertBlocks).not.toHaveBeenCalled();
  });

  it("cell の無い item は、表のすぐ下へ今までどおり段落", () => {
    const doc = [tableBlock(tCell, ROWS)];
    const ed = mkLive(doc);
    insertPaperNotes(ed, buildPaperOutline(doc), [{ place: 1, text: "メモ", recordId: "r1", cell: null }]);
    expect(ed.insertBlocks.mock.calls[0].slice(1)).toEqual(["tb", "after"]);
    expect(ed.updateBlock).not.toHaveBeenCalled();
  });
});
