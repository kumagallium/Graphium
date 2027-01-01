// @vitest-environment jsdom
// 計算の書き戻しのあとも、⌘Z で利用者の編集へ戻れること。
// 書き戻しが取り消しの 1 手になると、取り消すたびに書き直され、その手前へ進めなくなる

import { afterEach, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { applyCalcWritebacks } from "./writeback";

const hosts: HTMLElement[] = [];
afterEach(() => hosts.splice(0).forEach((h) => h.remove()));

const table = (id: string, head: string[], row: string[]) => ({
  id,
  type: "table",
  content: { type: "tableContent", headerRows: 1, rows: [{ cells: head }, { cells: row }] },
});
function open(blocks: unknown[]) {
  const editor: any = BlockNoteEditor.create({ initialContent: blocks as never });
  const host = document.body.appendChild(document.createElement("div"));
  hosts.push(host);
  editor.mount(host);
  return editor;
}
const text = (editor: any, id: string, col: number): string =>
  editor.getBlock(id).content.rows[1].cells[col].content.map((c: any) => c.text).join("");
/** セルの末尾に 1 文字打つ */
function type(editor: any, value: string, char: string) {
  const view = editor._tiptapEditor.view;
  let at = -1;
  view.state.doc.descendants((node: any, pos: number) => {
    if (node.isText && node.text === value) at = pos + value.length;
  });
  view.dispatch(view.state.tr.insertText(char, at));
}
/** 取り消しの 1 手をまとめる間隔（500ms）をあける */
const pause = () => new Promise((r) => setTimeout(r, 560));

for (const same of [true, false]) {
  it(`書き戻し先が${same ? "同じ" : "別の"}表でも、1 回ずつ前の編集へ戻る`, async () => {
    const editor = open(
      same ? [table("t", ["a", "b"], ["1", "10"])] : [table("t", ["a"], ["1"]), { id: "p", type: "paragraph" }, table("u", ["b"], ["10"])],
    );
    const [out, col] = same ? ["t", 1] : ["u", 0];
    const publish = () =>
      applyCalcWritebacks(editor, { c: [{ tableBlockId: out as string, column: "b", texts: [String(Number(text(editor, "t", 0)) * 10)] }] });
    await pause();
    type(editor, "1", "2");
    await pause();
    publish();
    await pause();
    type(editor, "12", "3");
    await pause();
    publish();
    expect([text(editor, "t", 0), text(editor, out as string, col as number)]).toEqual(["123", "1230"]);

    for (const expected of ["12", "1"]) {
      editor.undo();
      publish();
      expect([text(editor, "t", 0), text(editor, out as string, col as number)]).toEqual([expected, `${expected}0`]);
    }
    editor.redo();
    publish();
    expect(text(editor, "t", 0)).toBe("12");
  });
}
