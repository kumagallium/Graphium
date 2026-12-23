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

  const openEditor = () => {
    show(META);
    goto(5);
    act(() => screen.getByText(/Edit choices/).click());
    return screen.getByRole("textbox", { name: "Add a choice" });
  };

  it("一覧を 1 件ずつ編集できる（追加・書き換え・上へ・外す）。セルの値は変わらない", () => {
    const add = openEditor();
    fireEvent.change(add, { target: { value: "酵母" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect((add as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByRole("textbox", { name: "Choice 1" }), { target: { value: "小麦粉" } });
    fireEvent.click(screen.getByRole("button", { name: 'Move "酵母" up' }));
    fireEvent.click(screen.getByRole("button", { name: 'Remove "全粒粉" from the choices' }));
    fireEvent.change(add, { target: { value: "塩" } }); // 打ちかけも入る
    act(() => screen.getByText("Done").click());
    expect(store.getSnapshot().t.choices).toEqual({ 区分: ["小麦粉", "酵母", "乳製品", "塩"] });
    expect(text(2, 1)).toBe("乳");
  });

  it("複数行の貼り付けは 1 行ずつ足し、重複は入れない。Esc でやめると何も変えない", () => {
    const add = openEditor();
    fireEvent.paste(add, { clipboardData: { getData: () => "酵母\r\n粉\r\n塩\r\n" } });
    expect(screen.getAllByRole("textbox", { name: /^Choice/ }).map((x) => (x as HTMLInputElement).value)).toEqual([
      "粉", "全粒粉", "乳製品", "酵母", "塩",
    ]);
    fireEvent.keyDown(add, { key: "Escape" });
    expect(store.getSnapshot().t.choices).toEqual(META.choices);
  });

  it("変換を確定する Enter では足さない", () => {
    const add = openEditor();
    fireEvent.change(add, { target: { value: "こうぼ" } });
    fireEvent.keyDown(add, { key: "Enter", keyCode: 229 });
    expect((add as HTMLInputElement).value).toBe("こうぼ");
  });

  it("見出しを書き換えると、一覧も付いていく", () => {
    show(META);
    goto(1);
    type("け");
    expect(store.getSnapshot().t).toEqual({ columns: { 区分け: ["select"] }, choices: { 区分け: META.choices!.区分 } });
  });
});
