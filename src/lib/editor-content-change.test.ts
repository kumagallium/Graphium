// @vitest-environment jsdom
// subscribeEditorContentChange（本文の変化の購読）のテスト。実物の BlockNoteEditor で確かめる。
//
// 対象の不変条件:
// - onEditorContentChange と同じ回数だけ呼ばれる（画面が付く前に購読しても落ちない）
// - 外したあとは呼ばれない。依存が変わって購読し直しても、二重に呼ばれない

import { describe, it, expect, vi } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { subscribeEditorContentChange } from "./editor-content-change";

function mounted() {
  const editor = BlockNoteEditor.create();
  editor.mount(document.createElement("div"));
  return editor;
}

const edit = (editor: BlockNoteEditor, text: string) =>
  editor.updateBlock(editor.document[0], { type: "paragraph", content: text });

describe("subscribeEditorContentChange", () => {
  it("onEditorContentChange と同じ回数だけ呼ばれる", () => {
    const editor = mounted();
    const original = vi.fn();
    const ours = vi.fn();
    editor.onEditorContentChange(original);
    subscribeEditorContentChange(editor, ours);
    edit(editor, "a");
    edit(editor, "a"); // 中身が変わらない
    edit(editor, "b");
    editor._tiptapEditor.commands.setTextSelection(1);
    expect(original.mock.calls.length).toBeGreaterThan(0);
    expect(ours).toHaveBeenCalledTimes(original.mock.calls.length);
  });

  it("外したあとは呼ばれない", () => {
    const editor = mounted();
    const changed = vi.fn();
    const off = subscribeEditorContentChange(editor, changed);
    off();
    edit(editor, "a");
    expect(changed).not.toHaveBeenCalled();
  });

  it("購読し直しても二重に呼ばれない（同じ関数を 2 回渡しても片方ずつ外れる）", () => {
    const editor = mounted();
    const changed = vi.fn();
    subscribeEditorContentChange(editor, changed)();
    const offFirst = subscribeEditorContentChange(editor, changed);
    edit(editor, "a");
    expect(changed).toHaveBeenCalledTimes(1);
    const offSecond = subscribeEditorContentChange(editor, changed);
    offFirst();
    edit(editor, "b");
    expect(changed).toHaveBeenCalledTimes(2);
    offSecond();
  });

  it("画面が付く前に購読しても落ちず、付いたあとの変化で呼ばれる", () => {
    const editor = BlockNoteEditor.create();
    const changed = vi.fn();
    subscribeEditorContentChange(editor, changed);
    editor.mount(document.createElement("div"));
    edit(editor, "a");
    expect(changed).toHaveBeenCalled();
  });

  it("エディタが無ければ何もしない", () => {
    expect(() => subscribeEditorContentChange(null, vi.fn())()).not.toThrow();
  });
});
