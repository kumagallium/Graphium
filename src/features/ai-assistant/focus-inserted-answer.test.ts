// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { focusInsertedAnswer } from "./focus-inserted-answer";

function setup() {
  document.body.innerHTML = `<div id="ed" tabindex="0"></div><button id="b"></button><textarea id="t"></textarea>`;
  const dom = document.getElementById("ed") as HTMLElement;
  return { dom, editor: { setTextCursorPosition: vi.fn(), prosemirrorView: { dom } } };
}
afterEach(() => vi.unstubAllGlobals());

describe("focusInsertedAnswer", () => {
  it("ボタンを押したあとは、入れた最後の文の終わりへカーソルとフォーカスを移す", () => {
    const { dom, editor } = setup();
    document.getElementById("b")!.focus();
    focusInsertedAnswer(editor, [{ id: "a", content: [] }, { id: "p", content: [], children: [{ id: "c", content: [] }] }, { id: "img" }]);
    expect(editor.setTextCursorPosition).toHaveBeenCalledWith("c", "end");
    expect(document.activeElement).toBe(dom);
  });
  it("欄に打っている途中なら奪わない", () => {
    const { editor } = setup();
    const t = document.getElementById("t")!;
    t.focus();
    focusInsertedAnswer(editor, [{ id: "a", content: [] }]);
    expect(document.activeElement).toBe(t);
    expect(editor.setTextCursorPosition).not.toHaveBeenCalled();
  });
  it("触って使う端末ではキーボードを出さない", () => {
    const { dom, editor } = setup();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    focusInsertedAnswer(editor, [{ id: "a", content: [] }]);
    expect(document.activeElement).not.toBe(dom);
  });
});
