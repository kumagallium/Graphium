// 表の端の Tab / Enter で何をするか
// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { tableEndActionFor, tableEndKeysExtension } from "./table-end-keys";

let editor: any;
afterEach(() => editor?.unmount());

function setup(rows: string[][]) {
  editor = BlockNoteEditor.create({
    extensions: [tableEndKeysExtension()],
    initialContent: [{ id: "t", type: "table", content: { type: "tableContent", rows: rows.map((cells) => ({ cells })) } }],
  });
  editor.mount(document.createElement("div"));
  return editor;
}

/** n 番目のセル（文書順）にカーソルを置いて、そのキーの扱いを返す */
function actionAt(n: number, key: "Tab" | "Enter") {
  const view = editor._tiptapEditor.view;
  const starts: number[] = [];
  view.state.doc.descendants((node: any, pos: number) => {
    if (node.type.name === "tableParagraph") starts.push(pos + 1);
  });
  editor._tiptapEditor.commands.setTextSelection(starts[n]);
  return tableEndActionFor(view.state, key);
}

describe("tableEndActionFor", () => {
  it("Tab は最後のセルだけが行を足す", () => {
    setup([["a", "b"], ["c", "d"]]);
    expect(actionAt(2, "Tab")).toBeNull();
    expect(actionAt(3, "Tab")).toEqual({ kind: "add-row", blockId: "t", column: 0 });
  });

  it("Enter は最後の行で行を足して同じ列へ。途中の行は既定に任せる", () => {
    setup([["a", "b"], ["c", ""]]);
    expect(actionAt(1, "Enter")).toBeNull();
    expect(actionAt(3, "Enter")).toEqual({ kind: "add-row", blockId: "t", column: 1 });
  });

  it("最後の行が全部空なら、Enter は表から出る", () => {
    setup([["a", "b"], ["", ""]]);
    expect(actionAt(2, "Enter")).toEqual({ kind: "leave", blockId: "t" });
  });
});
