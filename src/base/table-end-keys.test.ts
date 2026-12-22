// 表の端の Tab / Enter。実際のエディタを組み立て、キーを DOM に送って確かめる
// （BlockNote の表のキー設定より先に受けることも、これで分かる）
// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import {
  columnProtectionExtension,
  resolveTableProtection,
  setColumnProtectionResolver,
} from "../features/table-meta/column-protection";
import type { TableMeta } from "../lib/document-types";
import { tableEndKeysExtension } from "./table-end-keys";

beforeAll(() => {
  // jsdom には位置の計算が無い（scrollIntoView が使う）
  const rect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
  for (const proto of [Range.prototype, Element.prototype, Text.prototype] as any[]) {
    proto.getClientRects ??= () => [rect()];
    proto.getBoundingClientRect = rect; // jsdom の矩形には toJSON が無い
  }
});

let editor: any;
afterEach(() => editor?.unmount());

const table = (rows: string[][]) => ({
  id: "t",
  type: "table" as const,
  content: { type: "tableContent" as const, rows: rows.map((cells) => ({ cells })) },
});

function setup(
  rows: string[][],
  opts: { columns?: TableMeta["columns"]; after?: any[]; calcWrites?: any[]; nested?: boolean } = {},
) {
  const blocks = [table(rows), ...(opts.after ?? [])];
  editor = BlockNoteEditor.create({
    extensions: [columnProtectionExtension(), tableEndKeysExtension()],
    initialContent: (opts.nested ? [{ id: "parent", type: "paragraph", children: blocks }] : blocks) as any,
  });
  editor.mount(document.body.appendChild(document.createElement("div")));
  setColumnProtectionResolver(editor, (id) =>
    resolveTableProtection({ columns: opts.columns }, { calc: opts.calcWrites ?? [] }, id),
  );
  return editor;
}

const view = () => editor._tiptapEditor.view;

/** n 番目のセル（文書順）の末尾にカーソルを置く */
function goto(n: number) {
  const ends: number[] = [];
  view().state.doc.descendants((node: any, pos: number) => {
    if (node.type.name === "tableParagraph") ends.push(pos + 1 + node.content.size);
  });
  editor._tiptapEditor.commands.setTextSelection(ends[n]);
}

function press(key: "Tab" | "Enter", init: KeyboardEventInit = {}) {
  view().dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
}

const rowCount = () => editor.getBlock("t").content.rows.length;

/** カーソルのある場所。表の中なら [行, 列]、外ならブロックの種類 */
function cursor(): [number, number] | string {
  const { $from } = view().state.selection;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.spec.tableRole === "cell" || $from.node(d).type.spec.tableRole === "header_cell") {
      return [$from.index(d - 2), $from.index(d - 1)];
    }
  }
  return editor.getTextCursorPosition().block.type;
}

describe("行を足す", () => {
  it("最後のセルで Tab: 行を足して左端へ。⌘Z 1 回で行もカーソルも戻る", () => {
    setup([["a", "b"], ["c", "d"]]);
    goto(3);
    press("Tab");
    expect(rowCount()).toBe(3);
    expect(cursor()).toEqual([2, 0]);
    editor.undo();
    expect(rowCount()).toBe(2);
  });

  it("途中のセルの Tab と Enter は行を足さない", () => {
    setup([["a", "b"], ["c", "d"]]);
    goto(0);
    press("Tab");
    expect(cursor()).toEqual([0, 1]);
    press("Enter");
    expect(cursor()).toEqual([1, 1]);
    expect(rowCount()).toBe(2);
  });

  it("最後の行の Enter は、行を足して同じ列へ", () => {
    setup([["a", "b"], ["c", "d"]]);
    goto(3);
    press("Enter");
    expect(rowCount()).toBe(3);
    expect(cursor()).toEqual([2, 1]);
  });

  for (const type of ["datetime-auto", "protected"] as const) {
    it(`左端が ${type} の列なら、Tab は書ける最初の列へ`, () => {
      setup([["Time", "Sample"], ["x", "a"]], { columns: { Time: [type] } });
      goto(3);
      press("Tab");
      expect(cursor()).toEqual([2, 1]);
    });

    it(`${type} の列で Enter を押しても、書ける最初の列へ`, () => {
      setup([["Time", "Sample"], ["x", "a"]], { columns: { Time: [type] } });
      goto(2);
      press("Enter");
      expect(cursor()).toEqual([2, 1]);
    });
  }

  it("日時の列の見出しが消えていても、その列には入らない", () => {
    setup([["", "Sample"], ["2026-12-23 08:00", "a"]], { columns: { Time: ["datetime-auto"] } });
    goto(3);
    press("Tab");
    expect(cursor()).toEqual([2, 1]);
  });

  it("計算が書く列も、移る先にしない", () => {
    setup([["result", "input"], ["1", "a"]], {
      calcWrites: [{ tableBlockId: "t", column: "result", texts: ["1"] }],
    });
    goto(3);
    press("Tab");
    expect(cursor()).toEqual([2, 1]);
  });

  it("書ける列が 1 つも無い表では何もしない", () => {
    setup([["Time", "Fixed"], ["x", "f"]], { columns: { Time: ["datetime-auto"], Fixed: ["protected"] } });
    for (const key of ["Tab", "Enter"] as const) {
      goto(3);
      press(key);
      expect(rowCount()).toBe(2);
      expect(cursor()).toEqual([1, 1]);
    }
  });
});

describe("表から出る", () => {
  it("全部空の最後の行で Enter: 次の段落へ移り、行は消さない", () => {
    setup([["a"], [""]], { after: [{ id: "p", type: "paragraph", content: "tail" }] });
    goto(1);
    press("Enter");
    expect(rowCount()).toBe(2);
    expect(editor.getTextCursorPosition().block.id).toBe("p");
  });

  it("日時だけが入った最後の行は空とみなす", () => {
    setup([["Time", "Sample"], ["2026-01-01 10:00", ""]], { columns: { Time: ["datetime-auto"] } });
    goto(3);
    press("Enter");
    expect(rowCount()).toBe(2);
    expect(cursor()).toBe("paragraph");
  });

  it("保護の列と、計算が書いたセルも数えない", () => {
    setup([["Fixed", "result", "Sample"], ["f", "1", ""]], {
      columns: { Fixed: ["protected"] },
      calcWrites: [{ tableBlockId: "t", column: "result", texts: ["1"] }],
    });
    goto(5);
    press("Enter");
    expect(rowCount()).toBe(2);
    expect(cursor()).toBe("paragraph");
  });

  for (const nested of [false, true]) {
    for (const [name, block] of [
      ["画像", { type: "image" }],
      ["区切り線", { type: "divider" }],
      ["別の表", { type: "table", content: { type: "tableContent", rows: [{ cells: ["h"] }] } }],
    ] as const) {
      it(`次が${name}なら、表の直後に段落を作って移る${nested ? "（入れ子）" : ""}`, () => {
        setup([["a"], [""]], { after: [{ id: "x", ...block }], nested });
        goto(1);
        press("Enter");
        expect(cursor()).toBe("paragraph");
        const blocks = nested ? editor.document[0].children : editor.document;
        expect(blocks.slice(0, 3).map((b: any) => b.type)).toEqual(["table", "paragraph", block.type]);
      });
    }
  }

  it("入れ子の表でも、次の兄弟の段落へ移る", () => {
    setup([["a"], [""]], { after: [{ id: "p", type: "paragraph", content: "tail" }], nested: true });
    goto(1);
    press("Enter");
    expect(editor.getTextCursorPosition().block.id).toBe("p");
  });
});

describe("何もしない場面", () => {
  it("変換中のキーは受けない", () => {
    setup([["a"], ["b"]]);
    goto(1);
    press("Enter", { isComposing: true });
    press("Enter", { keyCode: 229 } as KeyboardEventInit);
    expect(rowCount()).toBe(2);
  });

  it("候補メニューを開いている間は行を足さない", () => {
    setup([["a"], ["b"]]);
    goto(1);
    const menu = editor.getExtension(SuggestionMenu);
    menu.addSuggestionMenu({ triggerCharacter: "@" });
    menu.openSuggestionMenu("@");
    expect(menu.shown()).toBe(true);
    press("Tab");
    press("Enter");
    expect(rowCount()).toBe(2);
  });

  it("Shift 付きは受けない", () => {
    setup([["a"], ["b"]]);
    goto(1);
    press("Enter", { shiftKey: true });
    press("Tab", { shiftKey: true });
    expect(rowCount()).toBe(2);
  });
});
