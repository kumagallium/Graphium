// @vitest-environment jsdom
// 数式の確定・表の取り込み・余白の押下で「続きを書く場所」を用意する操作の回帰テスト

import { describe, it, expect, vi, afterEach } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { appendParagraphIfLast, focusDocumentEnd, focusParagraphAfter } from "./tail-paragraph";

function createEditor(initialContent: any[]) {
  return BlockNoteEditor.create({ initialContent } as any) as any;
}

const table = {
  id: "tbl",
  type: "table",
  content: { type: "tableContent", rows: [{ cells: ["a", "b"] }] },
};

const types = (editor: any) => editor.document.map((b: any) => b.type);
const cursorId = (editor: any) => editor.getTextCursorPosition().block.id;

afterEach(() => vi.useRealTimers());

describe("focusParagraphAfter", () => {
  it("次が段落なら、増やさずにその先頭へ移る", () => {
    const editor = createEditor([
      { id: "a", type: "codeBlock", content: "x" },
      { id: "b", type: "paragraph", content: "続き" },
    ]);
    focusParagraphAfter(editor, "a");
    expect(types(editor)).toEqual(["codeBlock", "paragraph"]);
    expect(cursorId(editor)).toBe("b");
  });

  it("次が無ければ段落を作る", () => {
    const editor = createEditor([{ id: "a", type: "codeBlock", content: "x" }]);
    focusParagraphAfter(editor, "a");
    expect(types(editor)).toEqual(["codeBlock", "paragraph"]);
    expect(cursorId(editor)).toBe(editor.document[1].id);
  });

  it("次が段落でなければ、間に段落を作る", () => {
    const editor = createEditor([{ id: "a", type: "codeBlock", content: "x" }, table]);
    focusParagraphAfter(editor, "a");
    expect(types(editor)).toEqual(["codeBlock", "paragraph", "table"]);
    expect(cursorId(editor)).toBe(editor.document[1].id);
  });
});

describe("appendParagraphIfLast", () => {
  it("末尾のブロックなら空の段落を足してカーソルを置く", () => {
    const editor = createEditor([table]);
    appendParagraphIfLast(editor, "tbl");
    expect(types(editor)).toEqual(["table", "paragraph"]);
    expect(cursorId(editor)).toBe(editor.document[1].id);
  });

  it("末尾でなければ何もしない", () => {
    const editor = createEditor([table, { type: "paragraph", content: "後ろ" }]);
    appendParagraphIfLast(editor, "tbl");
    expect(types(editor)).toEqual(["table", "paragraph"]);
  });
});

describe("focusDocumentEnd", () => {
  it("末尾が段落なら増やさず、その段落にカーソルを置く", () => {
    const editor = createEditor([table, { id: "p", type: "paragraph", content: "末尾" }]);
    focusDocumentEnd(editor);
    expect(types(editor)).toEqual(["table", "paragraph"]);
    expect(cursorId(editor)).toBe("p");
  });

  it("末尾が段落でなければ段落を足す", () => {
    const editor = createEditor([{ type: "paragraph", content: "前" }, table]);
    focusDocumentEnd(editor);
    expect(types(editor)).toEqual(["paragraph", "table", "paragraph"]);
    expect(cursorId(editor)).toBe(editor.document[2].id);
  });
});
