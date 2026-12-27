// @vitest-environment jsdom
// 本文の画面が付く前に重ねようとしても落ちず、付いたら追いつくこと
import { describe, expect, it, vi } from "vitest";
import { onBodyChange, viewOf } from "./ReviewSurface";

/** tiptap は、画面が付く前の view.dom で例外を投げる */
function fakeEditor() {
  const listeners = new Map<string, Set<() => void>>();
  let dom: HTMLElement | null = null;
  const view = {
    get dom() {
      if (!dom) throw new Error("[tiptap error]: The editor view is not available.");
      return dom;
    },
  };
  const tiptap = {
    view,
    on: (e: string, f: () => void) => listeners.set(e, (listeners.get(e) ?? new Set()).add(f)),
    off: (e: string, f: () => void) => listeners.get(e)?.delete(f),
  };
  return { editor: { _tiptapEditor: tiptap }, emit: (e: string) => listeners.get(e)?.forEach((f) => f()), mount: () => (dom = document.createElement("div")) };
}

describe("ReviewSurface の本文とのつなぎ", () => {
  it("画面が付く前は null を返し、付いたら知らせる", () => {
    const f = fakeEditor();
    const changed = vi.fn();
    expect(viewOf(f.editor)).toBeNull();
    const stop = onBodyChange(f.editor, changed);
    const dom = f.mount();
    f.emit("mount");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(viewOf(f.editor)).not.toBeNull();
    dom.dispatchEvent(new Event("compositionend"));
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    f.emit("update");
    dom.dispatchEvent(new Event("compositionend"));
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
