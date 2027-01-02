// @vitest-environment jsdom
// Enter のたびに DOM を読み直してよいのは、利用者のキー入力のときだけ。
// iOS では OS が先に行を割り、ProseMirror が差分を読んでいる途中で作り物の Enter を流す。
// そこで読み直すと選択が行頭へ飛び、空行が「上」にできる

import { describe, expect, it, vi } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { StepBlock } from "./view";
import { stepTitleEnterExtension } from "./step-title-enter";

function setup(blocks: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: blocks,
    extensions: [stepTitleEnterExtension],
  });
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  const view = editor.prosemirrorView;
  const flush = vi.spyOn(view.domObserver, "flush");
  const press = (isTrusted: boolean) => {
    const event = { key: "Enter", isTrusted, preventDefault() {} };
    return view.someProp("handleKeyDown", (f: any) => f(view, event));
  };
  return { editor, flush, press };
}

describe("stepTitleEnter", () => {
  it("ProseMirror が作った Enter では DOM を読み直さない（iOS で空行が上にできない）", () => {
    const { editor, flush, press } = setup([{ id: "a", type: "paragraph", content: "first" }]);
    editor.setTextCursorPosition("a", "end");
    flush.mockClear();
    press(false);
    expect(flush).not.toHaveBeenCalled();
    expect(editor.document.slice(0, 2).map((b: any) => b.content.map((c: any) => c.text).join(""))).toEqual(["first", ""]);
  });

  it("利用者のキー入力では、保留中の選択を読み直してから判定する", () => {
    const { editor, flush, press } = setup([{ id: "a", type: "paragraph", content: "first" }]);
    editor.setTextCursorPosition("a", "end");
    flush.mockClear();
    press(true);
    expect(flush).toHaveBeenCalled();
  });

  it("作り物の Enter でも、ステップの題では中身へ入る", () => {
    const { editor, press } = setup([{ id: "s", type: "step", content: "title" }]);
    editor.setTextCursorPosition("s", "end");
    press(false);
    expect(editor.getBlock("s").children).toHaveLength(1);
  });
});
