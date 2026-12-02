// editor-ops を実物の BlockNoteEditor（ヘッドレス）で確かめる

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { StepBlock } from "../../blocks/step/view";
import { moveToStep, undoWrite, writeAtCursor } from "./editor-ops";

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
