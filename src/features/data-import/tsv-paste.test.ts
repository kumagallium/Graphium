// @vitest-environment jsdom
// 文字だけのタブ区切りの貼り付けが表になる・表のセルに広がることの回帰テスト

import { describe, it, expect, afterEach } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { setColumnProtectionResolver, resolveTableProtection } from "../table-meta/column-protection";
import { readCellText } from "../table-meta/table-cells";
import { handleTsvPaste, parseTsvPaste } from "./tsv-paste";

const TSV = "温度\t抵抗\n300\t1.7\n400\t2.4\n";

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

function createEditor(initialContent: any[]) {
  const editor = BlockNoteEditor.create({ initialContent } as any) as any;
  host = document.createElement("div");
  document.body.appendChild(host);
  editor.mount(host);
  return editor;
}

function paste(editor: any, data: Record<string, string>, target?: Element) {
  let prevented = false;
  const event = {
    target: target ?? editor.domElement,
    clipboardData: {
      types: Object.keys(data),
      files: [],
      getData: (type: string) => data[type] ?? "",
    },
    preventDefault: () => (prevented = true),
    stopImmediatePropagation: () => {},
  } as unknown as ClipboardEvent;
  return { handled: handleTsvPaste(editor, event), prevented };
}

const grid = (block: any) => block.content.rows.map((r: any) => r.cells.map((c: any) => readCellText(c)));

const table = {
  id: "tbl",
  type: "table",
  content: {
    type: "tableContent",
    rows: [{ cells: ["名前", "値"] }, { cells: ["a", "1"] }],
  },
};

/** 表の row 行 col 列のセルにカーソルを置く */
function cursorInCell(editor: any, row: number, col: number) {
  const view = editor._tiptapEditor.view;
  let pos = -1;
  view.state.doc.descendants((node: any, nodePos: number) => {
    if (node.type.name !== "table") return true;
    let offset = nodePos + 1;
    for (let r = 0; r < row; r++) offset += node.child(r).nodeSize;
    offset += 1;
    for (let c = 0; c < col; c++) offset += node.child(row).child(c).nodeSize;
    pos = offset + 2;
    return false;
  });
  editor._tiptapEditor.commands.setTextSelection(pos);
}

describe("parseTsvPaste", () => {
  it("2 行 2 列以上で列数のそろったタブ区切りを格子にする", () => {
    expect(parseTsvPaste({ text: "a\tb\r\n1\t2\r\n" })).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("HTML がある・1 行・1 列・列数がそろわない・全行が字下げ、は扱わない", () => {
    expect(parseTsvPaste({ text: TSV, html: "<table></table>" })).toBeNull();
    expect(parseTsvPaste({ text: "a\tb" })).toBeNull();
    expect(parseTsvPaste({ text: "a\nb" })).toBeNull();
    expect(parseTsvPaste({ text: "a\tb\n1" })).toBeNull();
    expect(parseTsvPaste({ text: "\treturn 1\n\treturn 2" })).toBeNull();
    expect(parseTsvPaste({ text: TSV, types: ["blocknote/html"] })).toBeNull();
  });
});

describe("parseTsvPaste: 長い入力", () => {
  it("改行が何万行も続く文字でも、すぐ終わる", () => {
    const started = performance.now();
    // 末尾でない所に長い改行がある入力
    expect(parseTsvPaste({ text: `a${"\n".repeat(200_000)}b` })).toBeNull();
    expect(parseTsvPaste({ text: `a\tb\n1\t2${"\n".repeat(200_000)}` })).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseTsvPaste({ text: `a\tb\r\n1\t2\r\n\r\n` })).toEqual([["a", "b"], ["1", "2"]]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("handleTsvPaste", () => {
  it("空の行に貼ると表になり、1 回の元に戻すで戻る", () => {
    const editor = createEditor([{ type: "paragraph", content: [] }]);
    expect(paste(editor, { "text/plain": TSV })).toEqual({ handled: true, prevented: true });
    expect(editor.document[0].type).toBe("table");
    expect(grid(editor.document[0])).toEqual([
      ["温度", "抵抗"],
      ["300", "1.7"],
      ["400", "2.4"],
    ]);
    editor.undo();
    expect(editor.document.map((b: any) => b.type)).toEqual(["paragraph"]);
  });

  it("表のセルに貼ると、そこを左上にして広がり、足りない行と列が増える", () => {
    const editor = createEditor([table]);
    cursorInCell(editor, 1, 1);
    expect(paste(editor, { "text/plain": "2\tx\n3\t\n" }).handled).toBe(true);
    expect(grid(editor.getBlock("tbl"))).toEqual([
      ["名前", "値", ""],
      ["a", "2", "x"],
      ["", "3", ""],
    ]);
    editor.undo();
    expect(grid(editor.getBlock("tbl"))).toEqual([
      ["名前", "値"],
      ["a", "1"],
    ]);
  });

  it("保護された列に掛かるときは、何も書かずに任せる", () => {
    const editor = createEditor([table]);
    setColumnProtectionResolver(editor, (id) =>
      resolveTableProtection({ columns: { 値: ["protected"] } } as any, undefined, id),
    );
    cursorInCell(editor, 1, 0);
    expect(paste(editor, { "text/plain": "b\t2\nc\t3" })).toEqual({ handled: false, prevented: false });
    expect(grid(editor.getBlock("tbl"))).toEqual([
      ["名前", "値"],
      ["a", "1"],
    ]);
  });

  it("文章のある行・コードブロック・入力欄の中では何もしない", () => {
    const text = createEditor([{ type: "paragraph", content: "本文" }]);
    expect(paste(text, { "text/plain": TSV }).handled).toBe(false);
    host!.remove();

    const code = createEditor([{ type: "codeBlock", content: "" }]);
    expect(paste(code, { "text/plain": TSV }).handled).toBe(false);
    host!.remove();

    const input = createEditor([{ type: "paragraph", content: [] }]);
    expect(paste(input, { "text/plain": TSV }, document.createElement("textarea")).handled).toBe(false);
  });
});
