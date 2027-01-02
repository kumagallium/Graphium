// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { toggleBlockType } from "./quick-block-type-buttons";

function setup(blocks: any[]) {
  const editor: any = BlockNoteEditor.create({ initialContent: blocks });
  editor.mount(document.body.appendChild(document.createElement("div")));
  return editor;
}

describe("書式バーの見出し・箇条書きボタン", () => {
  it("押すとカーソルの行が見出しになり、もう一度押すとふつうの行に戻る（文字は残る）", () => {
    const editor = setup([{ id: "a", type: "paragraph", content: "title" }]);
    editor.setTextCursorPosition("a", "end");
    toggleBlockType(editor, { type: "heading", props: { level: 2 } });
    expect(editor.getBlock("a")).toMatchObject({ type: "heading", props: { level: 2 } });
    toggleBlockType(editor, { type: "heading", props: { level: 2 } });
    expect(editor.getBlock("a")).toMatchObject({ type: "paragraph", content: [{ text: "title" }] });
  });

  it("別の大きさの見出しを押すと、大きさだけ変わる", () => {
    const editor = setup([{ id: "a", type: "heading", props: { level: 1 }, content: "title" }]);
    editor.setTextCursorPosition("a", "end");
    toggleBlockType(editor, { type: "heading", props: { level: 3 } });
    expect(editor.getBlock("a")).toMatchObject({ type: "heading", props: { level: 3 } });
  });

  it("表のように行の種類を変えられないブロックには触らない", () => {
    const editor = setup([{ id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: ["x"] }] } }]);
    editor.setTextCursorPosition("t");
    toggleBlockType(editor, { type: "heading", props: { level: 1 } });
    expect(editor.getBlock("t").type).toBe("table");
  });
});
