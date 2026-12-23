// 選択肢の列: 実際のエディタを組み立て、キーと一覧の操作でセルに入るまでを確かめる
// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { tableEndKeysExtension } from "../../base/table-end-keys";
import type { TableMeta } from "../../lib/document-types";
import { TableMetaStoreProvider, useTableMetaStore, type TableMetaStoreValue } from "./store";
import { selectCellKeysExtension } from "./select-cell-keys";
import { SelectCellLayer } from "./select-cell-layer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  const rect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
  for (const proto of [Range.prototype, Element.prototype, Text.prototype] as any[]) {
    proto.getClientRects ??= () => [rect()];
    proto.getBoundingClientRect = rect;
  }
});

let editor: any;
let store: TableMetaStoreValue;
let host: HTMLElement;

function Probe() {
  store = useTableMetaStore();
  return null;
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  editor = BlockNoteEditor.create({
    extensions: [tableEndKeysExtension(), selectCellKeysExtension()],
    initialContent: [
      {
        id: "t",
        type: "table",
        content: { type: "tableContent", rows: [{ cells: ["材料", "区分"] }, { cells: ["小麦", ""] }, { cells: ["牛乳", "乳"] }] },
      },
    ] as any,
  });
  editor.mount(host.appendChild(document.createElement("div")));
});
afterEach(() => {
  cleanup();
  editor.unmount();
  host.remove();
});

function show(meta: TableMeta, readOnly = false) {
  render(
    <TableMetaStoreProvider>
      <Probe />
      <SelectCellLayer editor={editor} wrapperEl={host} readOnly={readOnly} />
    </TableMetaStoreProvider>,
  );
  act(() => store.restore({ t: meta }));
}
const view = () => editor._tiptapEditor.view;
const text = (r: number, c: number) => editor.getBlock("t").content.rows[r].cells[c].content.map((x: any) => x.text).join("");
/** n 番目のセル（文書順）の末尾にカーソルを置く */
function goto(n: number) {
  const ends: number[] = [];
  view().state.doc.descendants((node: any, pos: number) => {
    if (node.type.name === "tableParagraph") ends.push(pos + 1 + node.content.size);
  });
  act(() => {
    view().focus();
    editor._tiptapEditor.commands.setTextSelection(ends[n]);
  });
}
const type = (s: string) => act(() => view().dispatch(view().state.tr.insertText(s)));
const press = (key: string) =>
  act(() => void view().dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);

const META: TableMeta = { columns: { 区分: ["select"] }, choices: { 区分: ["粉", "全粒粉", "乳製品"] } };

describe("選択肢の一覧", () => {
  it("選択肢の列のデータのセルでだけ出る", () => {
    show(META);
    goto(3);
    expect(options()).toEqual(["粉", "全粒粉", "乳製品"]);
    goto(2);
    expect(options()).toEqual([]);
    goto(1); // 見出し
    expect(options()).toEqual([]);
  });

  it("打つと絞り込み、↓ Enter で入る。⌘Z で戻る", () => {
    show(META);
    goto(3);
    type("粒");
    expect(options()[0]).toBe("全粒粉");
    press("ArrowDown");
    press("Enter");
    expect(text(1, 1)).toBe("全粒粉");
    expect(options()).toEqual([]);
    act(() => editor.undo());
    expect(text(1, 1)).not.toBe("全粒粉");
  });

  it("選んでいなければ、Enter は打った文字のまま次の行へ", () => {
    show(META);
    goto(3);
    type("粉");
    press("Enter");
    expect(text(1, 1)).toBe("粉");
    expect(view().state.selection.$from.parent.textContent).toBe("乳");
  });

  it("クリックで入る。書いてある値は置き換わる", () => {
    show(META);
    goto(5);
    act(() => screen.getByText("乳製品").click());
    expect(text(2, 1)).toBe("乳製品");
  });

  it("一覧に無い値は、選択肢に足せる", () => {
    show(META);
    goto(3);
    type("塩");
    press("ArrowDown");
    press("Enter");
    expect(text(1, 1)).toBe("塩");
    expect(store.getSnapshot().t.choices).toEqual({ 区分: ["粉", "全粒粉", "乳製品", "塩"] });
  });

  it("Esc で閉じたら、同じセルで打っても出さない", () => {
    show(META);
    goto(3);
    press("Escape");
    type("粉");
    expect(options()).toEqual([]);
  });

  it("矢印で通りかかっただけでは出さない（表の中を動ける）", () => {
    show(META);
    goto(2);
    press("ArrowRight");
    goto(3);
    expect(options()).toEqual([]);
    type("粉");
    expect(options().length).toBeGreaterThan(0);
  });

  it("読み取り専用では出さない", () => {
    show(META, true);
    goto(3);
    expect(options()).toEqual([]);
  });

  it("一覧を編集できる。セルの値は変わらない", () => {
    show(META);
    goto(5);
    act(() => screen.getByText(/Edit choices/).click());
    const area = screen.getByRole("textbox", { name: /Choices/ });
    fireEvent.change(area, { target: { value: "粉\n\n酵母\n粉" } });
    act(() => screen.getByText("Done").click());
    expect(store.getSnapshot().t.choices).toEqual({ 区分: ["粉", "酵母"] });
    expect(text(2, 1)).toBe("乳");
  });

  it("見出しを書き換えると、一覧も付いていく", () => {
    show(META);
    goto(1);
    type("け");
    expect(store.getSnapshot().t).toEqual({ columns: { 区分け: ["select"] }, choices: { 区分け: META.choices!.区分 } });
  });
});
