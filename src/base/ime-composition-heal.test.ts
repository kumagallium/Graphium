// @vitest-environment jsdom
//
// WebKit（デスクトップ版・Safari）で、空の箇条書きの中で日本語の変換を Enter で確定すると、
// 箇条書きが外れて「段落＋改行」に化ける不具合の回帰テスト。
// 実際の IME は jsdom に無いので、Safari の実機トレースで見た transaction をそのまま流す:
//   compositionstart → 確定の直前に prosemirror-view が block を「id の違う段落＋hardBreak」に
//   作り替える → 確定文字が入る → compositionend

import { afterEach, describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { Decoration, DecorationSet } from "prosemirror-view";
import { TextSelection } from "prosemirror-state";
import { imeCompositionHealExtension } from "./ime-composition-heal";

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function setup() {
  const editor = BlockNoteEditor.create({
    initialContent: [
      {
        id: "parent",
        type: "bulletListItem",
        content: "親",
        children: [
          { id: "empty", type: "bulletListItem", content: "" },
          { id: "next", type: "bulletListItem", content: "次" },
        ],
      },
    ],
    extensions: [imeCompositionHealExtension],
  } as any) as any;
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  editor.setTextCursorPosition("empty", "start");
  return { editor, view: editor._tiptapEditor.view };
}

/** id で blockContainer の位置とノードを探す */
function findBlock(view: any, id: string) {
  let found: { pos: number; node: any } | null = null;
  view.state.doc.descendants((n: any, pos: number) => {
    if (found) return false;
    if (n.type.name === "blockContainer" && n.attrs.id === id) {
      found = { pos, node: n };
      return false;
    }
    return true;
  });
  return found as unknown as { pos: number; node: any };
}

const summary = (editor: any) =>
  editor.document.map((b: any) => ({
    id: b.id,
    type: b.type,
    text: (b.content ?? []).map((c: any) => c.text ?? "").join(""),
    children: b.children.map((c: any) => ({
      id: c.id,
      type: c.type,
      content: c.content,
    })),
  }));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("空の箇条書きで変換を確定する（WebKit）", () => {
  it("段落＋改行に作り替えられても、元の箇条書き（同じ id）に戻す", async () => {
    const { editor, view } = setup();
    view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));

    // 実機トレースと同じ壊れ方: block ごと id の違う段落に置き換わり、中身は「（」＋改行
    const { pos, node } = findBlock(view, "empty");
    const schema = view.state.schema;
    const broken = schema.nodes.blockContainer.create({ id: "replaced" }, [
      schema.nodes.paragraph.create(null, [schema.text("（"), schema.nodes.hardBreak.create()]),
    ]);
    view.dispatch(view.state.tr.replaceWith(pos, pos + node.nodeSize, broken));

    view.dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "（" }));
    await nextFrame();

    const [parent] = summary(editor);
    expect(parent.children.map((c: any) => [c.id, c.type])).toEqual([
      ["empty", "bulletListItem"],
      ["next", "bulletListItem"],
    ]);
    expect(parent.children[0].content).toEqual([{ type: "text", text: "（", styles: {} }]);
    // カーソルは確定文字の直後
    const $from = view.state.selection.$from;
    expect($from.parent.textContent).toBe("（");
    expect($from.parentOffset).toBe(1);
  });

  it("正しく確定できたときは何もしない", async () => {
    const { editor, view } = setup();
    view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    view.dispatch(view.state.tr.insertText("（"));
    const before = view.state.doc;
    view.dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "（" }));
    await nextFrame();
    expect(view.state.doc).toBe(before);
    expect(summary(editor)[0].children[0]).toMatchObject({ id: "empty", type: "bulletListItem" });
  });
});

// ステップの欄・数式・計算ブロックなどは、エディタの中に自前の入力欄を描く。そこでの変換は本文と
// 関係ないのに、カーソルが残っているブロック（ステップの題など）へ確定文字を書き足していた。
describe("エディタの中に置いた別の入力欄で変換を確定する", () => {
  /** 本文でない入力欄を、エディタの中に置く（描画した中身は ProseMirror の管轄外） */
  function mountField(view: any, tag: "input" | "div") {
    const field = document.createElement(tag);
    if (tag === "div") field.setAttribute("contenteditable", "true");
    const { pos, node } = findBlock(view, "next");
    view.setProps({
      decorations: (state: any) =>
        DecorationSet.create(state.doc, [
          Decoration.widget(pos + node.nodeSize - 2, field, { stopEvent: () => true }),
        ]),
    });
    expect(view.dom.contains(field)).toBe(true);
    return field;
  }

  it.each(["input", "div"] as const)("%s の確定文字を本文に書き足さない", async (tag) => {
    const { editor, view } = setup();
    editor.setTextCursorPosition("next", "end");
    const before = view.state.doc;
    const field = mountField(view, tag);
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "小麦粉" }));
    await nextFrame();
    expect(view.state.doc.eq(before)).toBe(true);
  });
});

// 表の空のセルで確定すると、WebKit は文字を行の直下に <b> で包んで入れ、prosemirror-view が
// セルへ戻すときにカーソルを文字の前へ残す（実機の WKWebView のトレースで確定）。
describe("表の空のセルで変換を確定する（WebKit）", () => {
  function setupTable(first = "") {
    const editor = BlockNoteEditor.create({
      initialContent: [
        {
          id: "table",
          type: "table",
          content: { type: "tableContent", rows: [{ cells: [first, "隣"] }, { cells: ["", ""] }] },
        },
      ],
      extensions: [imeCompositionHealExtension],
    } as any) as any;
    const el = document.createElement("div");
    document.body.appendChild(el);
    editor.mount(el);
    const view = editor._tiptapEditor.view;
    const cells: number[] = [];
    view.state.doc.descendants((n: any, pos: number) => {
      if (n.type.name === "tableParagraph") cells.push(pos + 1);
    });
    const caret = (pos: number) =>
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    caret(cells[0] + first.length);
    return { view, cells, caret };
  }
  const start = (view: any) =>
    view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  const end = async (view: any, data: string) => {
    view.dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data }));
    await nextFrame();
  };

  it("カーソルを確定文字の後ろへ戻し、付いてしまった太字を外す", async () => {
    const { view, cells, caret } = setupTable();
    start(view);
    const { schema } = view.state;
    view.dispatch(view.state.tr.insert(cells[0], schema.text("水", [schema.marks.bold.create()])));
    caret(cells[0]);
    await end(view, "水");
    const { $from } = view.state.selection;
    expect($from.parent.textContent).toBe("水");
    expect($from.parentOffset).toBe(1);
    expect($from.parent.firstChild.marks).toEqual([]);
  });

  it("利用者が選んだ太字は残す", async () => {
    const { view, cells, caret } = setupTable();
    const bold = view.state.schema.marks.bold.create();
    view.dispatch(view.state.tr.setStoredMarks([bold]));
    start(view);
    view.dispatch(view.state.tr.insert(cells[0], view.state.schema.text("水", [bold])));
    caret(cells[0]);
    await end(view, "水");
    const { $from } = view.state.selection;
    expect($from.parentOffset).toBe(1);
    expect($from.parent.firstChild.marks).toEqual([bold]);
  });

  it("正しく確定できたときは何もしない", async () => {
    const { view } = setupTable("塩");
    start(view);
    view.dispatch(view.state.tr.insertText("水"));
    const before = view.state;
    await end(view, "水");
    expect(view.state).toBe(before);
  });

  it("確定のあとに別のセルへ移っていたら、引き戻さない", async () => {
    const { view, caret } = setupTable();
    start(view);
    view.dispatch(view.state.tr.insertText("水"));
    const next = view.state.selection.from + 4;
    caret(next);
    const at = view.state.selection.from;
    await end(view, "水");
    expect(view.state.selection.from).toBe(at);
  });

  it("書式の自動変換などで文字が変わっていたら、書き戻さない", async () => {
    const { view, cells } = setupTable();
    start(view);
    view.dispatch(view.state.tr.insertText("→", cells[0]));
    const before = view.state.doc;
    await end(view, "->");
    expect(view.state.doc).toBe(before);
  });
});
