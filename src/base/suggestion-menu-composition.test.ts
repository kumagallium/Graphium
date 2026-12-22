// @vitest-environment jsdom
//
// 「/」「@」のメニューと日本語 IME。iPad の日本語キーボードでは「/」自体が変換中の文字として入る。
// patches/@blocknote__core の変更と、src/base/ime-composition-heal.ts の組み合わせを守る。
// （実際の IME の動きは jsdom に無いので、view の「変換中」と DOM イベントで再現する）

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenu, insertOrUpdateBlockForSlashMenu } from "@blocknote/core/extensions";
import { TextSelection } from "prosemirror-state";
import { COMPOSITION_DROPPED_EVENT, imeCompositionHealExtension } from "./ime-composition-heal";

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function setup(text: string) {
  const editor = BlockNoteEditor.create({
    initialContent: [{ id: "x", type: "paragraph", content: text }],
    extensions: [imeCompositionHealExtension],
  } as any) as any;
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  editor.setTextCursorPosition("x", "end");
  const view = editor._tiptapEditor.view;
  view.coordsAtPos = () => ({ left: 10, right: 10, top: 20, bottom: 40 });
  const menu = editor.getExtension(SuggestionMenu);
  menu.addSuggestionMenu({ triggerCharacter: "/" });
  return { editor, view, menu };
}

/** 変換を始めて「/」を入れる（prosemirror-view の readDOMChange と同じ呼び方） */
function composeSlash(view: any) {
  view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  view.input.composing = true;
  const { from, to } = view.state.selection;
  const deflt = () => view.state.tr.insertText("/", from, to);
  const handled = view.someProp("handleTextInput", (f: any) => f(view, from, to, "/", deflt));
  if (!handled) view.dispatch(deflt());
}

/** 変換中の文節を置き換える。WebKit は文節全体を選択範囲として知らせてくる */
function updateComposition(view: any, start: number, text: string) {
  view.dispatch(view.state.tr.insertText(text, start, view.state.selection.to));
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, start + text.length)));
}

const blocks = (editor: any) =>
  editor.document.map((b: any) => [b.type, (b.content ?? []).map((c: any) => c.text).join("")]);

beforeEach(() => {
  // jsdom の矩形には toJSON が無い
  const rect = { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ ...rect, toJSON: () => rect }) as DOMRect,
  );
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("変換中の「/」でメニューを開く", () => {
  it("「/」が 1 つだけ入り、メニューが開いて位置が決まる", () => {
    const { editor, view, menu } = setup("前");
    // ブラウザでは、変換中の文字を守るために目印（data-decoration-id）が描かれない
    const query = Document.prototype.querySelector;
    vi.spyOn(Document.prototype, "querySelector").mockImplementation(function (this: Document, sel: string) {
      return sel.includes("data-decoration-id") ? null : query.call(this, sel);
    });
    composeSlash(view);
    expect(blocks(editor)[0]).toEqual(["paragraph", "前/"]);
    expect(menu.shown()).toBe(true);
    expect(menu.store.state).toMatchObject({ show: true, query: "" });
    expect(menu.store.state.referencePos).toMatchObject({ top: 20, bottom: 40 });
  });

  it("同じ変換の中で続けて打つと、閉じずに絞り込む", () => {
    const { view, menu } = setup("前");
    const start = view.state.selection.from;
    composeSlash(view);
    updateComposition(view, start, "/3");
    expect(menu.store.state).toMatchObject({ show: true, query: "3" });
  });
});

describe("変換中に項目を選ぶ", () => {
  it("変換が終わり、「/」が消え、入れたブロックが残る", async () => {
    const { editor, view, menu } = setup("前");
    composeSlash(view);
    menu.closeMenu();
    menu.clearQuery();
    expect(view.composing).toBe(false);
    insertOrUpdateBlockForSlashMenu(editor, { type: "heading", props: { level: 3 } } as any);
    await nextFrame();
    await nextFrame();
    expect(blocks(editor).slice(0, 2)).toEqual([["paragraph", "前"], ["heading", ""]]);
    expect(editor.getTextCursorPosition().block.type).toBe("heading");
    expect(document.querySelector("body > input")).toBeNull();
  });

  it("変換していないときは、打ち切りの処理をしない", () => {
    const { editor, view, menu } = setup("前");
    const dropped = vi.fn();
    view.dom.addEventListener(COMPOSITION_DROPPED_EVENT, dropped);
    const { from, to } = view.state.selection;
    view.someProp("handleTextInput", (f: any) => f(view, from, to, "/", () => view.state.tr.insertText("/", from, to)));
    menu.closeMenu();
    menu.clearQuery();
    expect(dropped).not.toHaveBeenCalled();
    expect(blocks(editor)[0]).toEqual(["paragraph", "前"]);
  });
});

describe("変換の確定で出た余計な行を消す処理（打ち切りではないとき）", () => {
  it("今までどおり消す", async () => {
    const { editor, view } = setup("前");
    view.dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    view.dispatch(view.state.tr.insertText("図"));
    editor.insertBlocks([{ type: "paragraph", content: "図" }], "x", "after");
    view.dom.dispatchEvent(new CompositionEvent("compositionend", { data: "図", bubbles: true }));
    await nextFrame();
    await nextFrame();
    expect(blocks(editor)[0]).toEqual(["paragraph", "前図"]);
    expect(blocks(editor).filter(([, t]: string[]) => t === "図")).toEqual([]);
  });
});
