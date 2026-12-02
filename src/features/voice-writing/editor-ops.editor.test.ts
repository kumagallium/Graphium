// editor-ops を実物の BlockNoteEditor（ヘッドレス）で確かめる

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { StepBlock } from "../../blocks/step/view";
import { applyTurnEdit, areAdjacentSiblings, currentBlockText, orderBlockIds, moveToStep, replaceWrittenText, undoTurnEdit, undoWrite, writeAtCursor } from "./editor-ops";

function makeEditor(initialContent: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: StepBlock() } as any,
  });
  return BlockNoteEditor.create({ schema, initialContent } as any);
}
const para = (text: string, id?: string) => ({ ...(id ? { id } : {}), type: "paragraph", content: [{ type: "text", text, styles: {} }] });
const step = (id: string, title: string, children: any[]) => ({
  id,
  type: "step",
  content: [{ type: "text", text: title, styles: {} }],
  children,
});
const txt = (b: any): string => (b.content ?? []).map((x: any) => x.text ?? "").join("");
const kids = (b: any): string[] => (b.children ?? []).map(txt);
const now = new Date(2026, 11, 2, 9, 5);
const cursorId = (e: any) => e.getTextCursorPosition().block.id;

describe("writeAtCursor", () => {
  it("ステップの題にカーソルがあれば本文の末尾へ、時刻つきで足す", () => {
    const e = makeEditor([step("s1", "計量", [para("強力粉 250 g")]), step("s2", "こねる", [])]);
    e.setTextCursorPosition("s1", "end");
    const w = writeAtCursor(e, "塩は 5 g", { now })!;
    expect(w.replacedEmpty).toBe(false);
    expect(kids((e.document as any[])[0])).toEqual(["強力粉 250 g", "[09:05] 塩は 5 g"]);
    expect(cursorId(e)).toBe(w.blockId);
    // 次の発話はその後ろに続く
    writeAtCursor(e, "次の文", { now });
    expect(kids((e.document as any[])[0])).toEqual(["強力粉 250 g", "[09:05] 塩は 5 g", "[09:05] 次の文"]);
  });

  it("ステップの中の段落にカーソルがあれば、その後ろへ", () => {
    const e = makeEditor([step("s1", "計量", [para("a", "p1"), para("b", "p2")])]);
    e.setTextCursorPosition("p1", "end");
    writeAtCursor(e, "挟む", { now });
    expect(kids((e.document as any[])[0])).toEqual(["a", "[09:05] 挟む", "b"]);
  });

  it("ステップの外では時刻を付けず、後ろに足す", () => {
    const e = makeEditor([para("前置き", "p1"), para("後ろ")]);
    e.setTextCursorPosition("p1", "end");
    const w = writeAtCursor(e, "メモです", { now })!;
    expect((e.document as any[]).map(txt)).toEqual(["前置き", "メモです", "後ろ"]);
    expect(w.replacedEmpty).toBe(false);
  });

  it("空の段落ならそこへ書き、undo で空に戻る", () => {
    const e = makeEditor([para("見出し前", "p0"), para("", "p1")]);
    e.setTextCursorPosition("p1", "start");
    const w = writeAtCursor(e, "ここに書く", { now })!;
    expect(w).toEqual({ blockId: "p1", replacedEmpty: true });
    expect((e.document as any[]).map(txt).slice(0, 2)).toEqual(["見出し前", "ここに書く"]);
    expect(undoWrite(e, w)).toBe(true);
    expect(txt((e.document as any[])[1])).toBe("");
  });

  it("追加した段落は undo で消え、二度目は false", () => {
    const e = makeEditor([para("a", "p1")]);
    e.setTextCursorPosition("p1", "end");
    const w = writeAtCursor(e, "b", { now })!;
    expect(undoWrite(e, w)).toBe(true);
    expect((e.document as any[]).map(txt)).toEqual(["a"]);
    expect(undoWrite(e, w)).toBe(false);
  });

  it("取り消したあとの発話は、消した段落があった場所に続く（文書の末尾へ飛ばない）", () => {
    const e = makeEditor([para("a", "p1"), para("z", "p9")]);
    e.setTextCursorPosition("p1", "end");
    const w = writeAtCursor(e, "b", { now })!;
    undoWrite(e, w);
    writeAtCursor(e, "c", { now });
    expect((e.document as any[]).map(txt)).toEqual(["a", "c", "z"]);
  });

  it("エディタが無ければ null", () => {
    expect(writeAtCursor(null, "x", { now })).toBeNull();
  });
});

describe("moveToStep", () => {
  const build = () =>
    makeEditor([
      para("導入", "p0"),
      step("s1", "計量", [para("a", "a1")]),
      step("s2", "こねる", []),
      step("s3", "焼成", [para("x", "x1"), para("y", "y1")]),
    ]);

  it("next: ステップの外なら、カーソルより後ろで最初のステップ", () => {
    const e = build();
    e.setTextCursorPosition("p0", "end");
    expect(moveToStep(e, "next")).toBe(true);
    expect(cursorId(e)).toBe("a1");
  });
  it("next: ステップの中なら文書順で次。子が無ければ題", () => {
    const e = build();
    e.setTextCursorPosition("a1", "end");
    expect(moveToStep(e, "next")).toBe(true);
    expect(cursorId(e)).toBe("s2");
    expect(moveToStep(e, "next")).toBe(true);
    expect(cursorId(e)).toBe("y1");
  });
  it("next: 最後のステップから先は false", () => {
    const e = build();
    e.setTextCursorPosition("x1", "end");
    expect(moveToStep(e, "next")).toBe(false);
    expect(cursorId(e)).toBe("x1");
  });
  it("番号で移る・範囲外は false", () => {
    const e = build();
    expect(moveToStep(e, 3)).toBe(true);
    expect(cursorId(e)).toBe("y1");
    expect(moveToStep(e, 1)).toBe(true);
    expect(cursorId(e)).toBe("a1");
    expect(moveToStep(e, 4)).toBe(false);
    expect(moveToStep(e, 0)).toBe(false);
  });
  it("移ったあとに書くと、そのステップの末尾へ続く", () => {
    const e = build();
    moveToStep(e, 3);
    writeAtCursor(e, "焼き色が付いた", { now });
    expect(kids((e.document as any[])[3])).toEqual(["x", "y", "[09:05] 焼き色が付いた"]);
  });
});

describe("replaceWrittenText", () => {
  it("ステップの中では頭の時刻を残して後ろだけ置き換える", () => {
    const e = makeEditor([step("s1", "計量", [para("[09:05] 塩は五グラム", "p1")])]);
    expect(replaceWrittenText(e, "p1", "塩は五グラム", "塩は 5 g")).toBe(true);
    expect(kids((e.document as any[])[0])).toEqual(["[09:05] 塩は 5 g"]);
  });

  it("ステップの外では文ぜんぶを置き換える", () => {
    const e = makeEditor([para("メモです", "p1")]);
    expect(replaceWrittenText(e, "p1", "メモです", "メモ")).toBe(true);
    expect((e.document as any[]).map(txt)).toEqual(["メモ"]);
  });

  it("手で直されていたら触らない・段落が無くても false", () => {
    const e = makeEditor([step("s1", "計量", [para("[09:05] 手で直した", "p1")])]);
    expect(replaceWrittenText(e, "p1", "塩は五グラム", "塩は 5 g")).toBe(false);
    expect(kids((e.document as any[])[0])).toEqual(["[09:05] 手で直した"]);
    expect(replaceWrittenText(e, "nothing", "x", "y")).toBe(false);
  });
});

describe("applyTurnEdit / undoTurnEdit", () => {
  const base = () => makeEditor([para("前", "p0"), para("A", "p1"), para("B", "p2"), para("後", "p3")]);

  it("bullets: 型だけ変わり、undo で元の型に戻る", () => {
    const e = base();
    const u = applyTurnEdit(e, { type: "edit", action: "bullets", targets: ["p1", "p2"] }, { now })!;
    expect((e.document as any[]).map((b) => b.type)).toEqual(["paragraph", "bulletListItem", "bulletListItem", "paragraph"]);
    expect((e.document as any[]).map(txt)).toEqual(["前", "A", "B", "後"]);
    expect(cursorId(e)).toBe("p2");
    expect(undoTurnEdit(e, u)).toBe(true);
    expect((e.document as any[]).map((b) => b.type)).toEqual(["paragraph", "paragraph", "paragraph", "paragraph"]);
  });

  it("numbered: 番号付きにして戻せる", () => {
    const e = base();
    const u = applyTurnEdit(e, { type: "edit", action: "numbered", targets: ["p1"] }, { now })!;
    expect((e.document as any[])[1].type).toBe("numberedListItem");
    undoTurnEdit(e, u);
    expect((e.document as any[])[1].type).toBe("paragraph");
  });

  it("heading: targets があれば最初の前に、無ければカーソルの後ろに足し、undo で消す", () => {
    const e = base();
    const u1 = applyTurnEdit(e, { type: "edit", action: "heading", targets: ["p2"], heading: "結果" }, { now })!;
    expect((e.document as any[]).map(txt)).toEqual(["前", "A", "結果", "B", "後"]);
    expect((e.document as any[])[2]).toMatchObject({ type: "heading", props: { level: 3 } });
    undoTurnEdit(e, u1);
    expect((e.document as any[]).map(txt)).toEqual(["前", "A", "B", "後"]);
    e.setTextCursorPosition("p1", "end");
    const u2 = applyTurnEdit(e, { type: "edit", action: "heading", targets: [], heading: "見出し" }, { now })!;
    expect((e.document as any[]).map(txt)).toEqual(["前", "A", "見出し", "B", "後"]);
    expect(cursorId(e)).toBe((u2 as any).id);
  });

  it("table: targets を表 1 つに置き換え、undo で元の id のまま戻る", () => {
    const e = base();
    const u = applyTurnEdit(
      e,
      { type: "edit", action: "table", targets: ["p1", "p2"], rows: [["試薬", "量"], ["NaCl", "5 g"]] },
      { now },
    )!;
    expect((e.document as any[]).map((b) => b.type)).toEqual(["paragraph", "table", "paragraph"]);
    expect(undoTurnEdit(e, u)).toBe(true);
    expect((e.document as any[]).map((b) => b.id)).toEqual(["p0", "p1", "p2", "p3"]);
    expect((e.document as any[]).map(txt)).toEqual(["前", "A", "B", "後"]);
  });

  it("文書に無い target は除き、全部無ければ null", () => {
    const e = base();
    expect(applyTurnEdit(e, { type: "edit", action: "bullets", targets: ["zz"] }, { now })).toBeNull();
    const u = applyTurnEdit(e, { type: "edit", action: "bullets", targets: ["zz", "p1"] }, { now })!;
    expect((e.document as any[])[1].type).toBe("bulletListItem");
    expect(u).toBeTruthy();
  });
});

describe("組み直しの柵（表は同じ親の下で隣り合う段落だけ）", () => {
  const tbl = [["材料", "分量"], ["粉", "250 g"]];
  const edit = (targets: string[]) => ({ type: "edit" as const, action: "table" as const, targets, rows: tbl });

  it("違うステップにまたがる表は作られない", () => {
    const e = makeEditor([step("s1", "計量", [para("a", "p1")]), step("s2", "こねる", [para("b", "p2")])]);
    const before = JSON.stringify(e.document);
    expect(applyTurnEdit(e, edit(["p1", "p2"]), { now })).toBeNull();
    expect(JSON.stringify(e.document)).toBe(before);
  });

  it("隣り合う段落の表を取り消すと、元の id・位置・ステップに戻る", () => {
    const e = makeEditor([step("s1", "計量", [para("x", "p0"), para("a", "p1"), para("b", "p2"), para("z", "p3")])]);
    const u = applyTurnEdit(e, edit(["p1", "p2"]), { now })!;
    expect(u.kind).toBe("table");
    expect(((e.document as any[])[0].children as any[]).map((b) => b.type)).toEqual(["paragraph", "table", "paragraph"]);
    expect(undoTurnEdit(e, u)).toBe(true);
    const k = (e.document as any[])[0].children as any[];
    expect(k.map((b) => b.id)).toEqual(["p0", "p1", "p2", "p3"]);
    expect(k.map(txt)).toEqual(["x", "a", "b", "z"]);
  });

  it("間に別の段落があると作らない", () => {
    const e = makeEditor([para("a", "p1"), para("m", "pm"), para("b", "p2")]);
    expect(applyTurnEdit(e, edit(["p1", "p2"]), { now })).toBeNull();
  });

  it("step の id を渡しても型は変わらない", () => {
    const e = makeEditor([step("s1", "計量", [para("a", "p1")])]);
    expect(applyTurnEdit(e, { type: "edit", action: "bullets", targets: ["s1"] }, { now })).toBeNull();
    expect((e.document as any[])[0].type).toBe("step");
  });

  it("補助: 今の文（時刻なし）・文書順・隣り合い", () => {
    const e = makeEditor([step("s1", "計量", [para("[09:05] 塩", "p1"), para("粉", "p2")])]);
    expect(currentBlockText(e, "p1")).toBe("塩");
    expect(currentBlockText(e, "nope")).toBeNull();
    expect(orderBlockIds(e, ["p2", "p1", "zz"])).toEqual(["p1", "p2"]);
    expect(areAdjacentSiblings(e, ["p1", "p2"])).toBe(true);
    expect(areAdjacentSiblings(e, ["p2", "p1"])).toBe(false);
  });
});
