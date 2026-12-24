// @vitest-environment jsdom
//
// インライン数式がスキーマに正しく登録され、保存済みノートを読み込んでも
// 落とされないことを確認する。
// （未登録のまま読み込むと BlockNote が inline content を黙って捨てるため、
//  本文から数式だけが消える。実際にこの事故を踏んだので回帰テストとして残す）

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import { inlineMathSpecs } from "./spec";
import { findInlinePosAfter, placeCursorAt } from "./cursor-after";

function createEditorWithInlineMath(initialContent: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs } as any,
    inlineContentSpecs: { ...defaultInlineContentSpecs, ...inlineMathSpecs } as any,
    styleSpecs: { ...defaultStyleSpecs } as any,
  });
  return BlockNoteEditor.create({ schema, initialContent } as any) as any;
}

describe("inlineMath のスキーマ登録", () => {
  it("保存済みノートの inlineMath が読み込みで消えない", () => {
    const editor = createEditorWithInlineMath([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "係数は ", styles: {} },
          { type: "inlineMath", props: { latex: "b = -0.126" } },
          { type: "text", text: " である", styles: {} },
        ],
      },
    ]);

    const content = editor.document[0].content;
    const inline = content.find((c: any) => c.type === "inlineMath");
    expect(inline).toBeDefined();
    expect(inline.props.latex).toBe("b = -0.126");
  });
});

describe("文中の数式を Enter で確定したあとのカーソル", () => {
  it("数式の直後の位置を見つけてカーソルを置ける", () => {
    const editor = createEditorWithInlineMath([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "係数 ", styles: {} },
          { type: "inlineMath", props: { latex: "b" } },
          { type: "text", text: " である", styles: {} },
        ],
      },
    ]);
    const host = document.createElement("div");
    document.body.appendChild(host);
    editor.mount(host);
    const view = editor._tiptapEditor.view;
    let mathPos = -1;
    view.state.doc.descendants((node: any, pos: number) => {
      if (node.type.name === "inlineMath") mathPos = pos;
    });

    const after = findInlinePosAfter(editor, view.nodeDOM(mathPos), "inlineMath");
    expect(after).toBe(mathPos + 1);
    placeCursorAt(editor, after!);
    expect(view.state.selection.from).toBe(mathPos + 1);
    editor.unmount?.();
    host.remove();
  });
});
