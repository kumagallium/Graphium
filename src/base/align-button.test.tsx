// @vitest-environment jsdom
// 配置ボタンは、寄せても意味の無いブロックでは出さない

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { BlockNoteContext } from "@blocknote/react";
import { StepBlock } from "../blocks/step/view";
import { supportsAlignment } from "../features/block-alignment/supports-alignment";
import { withAlignableButtons } from "./align-button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

function show(type: string) {
  const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any });
  const editor: any = BlockNoteEditor.create({ schema, initialContent: [{ id: "b", type, content: "a" }] as any });
  editor.mount(document.createElement("div"));
  editor.setTextCursorPosition("b", "start");
  render(
    <BlockNoteContext.Provider value={{ editor } as any}>
      {withAlignableButtons([<button key="textAlignRightButton">right</button>, <button key="boldStyleButton">bold</button>])}
    </BlockNoteContext.Provider>,
  );
  return { right: screen.queryByText("right"), bold: screen.queryByText("bold") };
}

describe("配置ボタン", () => {
  it.each([["paragraph"], ["heading"]])("%s には出す", (type) => {
    expect(show(type).right).not.toBeNull();
  });

  it("ステップには配置だけ出さない", () => {
    const { right, bold } = show("step");
    expect(right).toBeNull();
    expect(bold).not.toBeNull();
  });

  it("効かない種類は出さず、効く種類は残す", () => {
    for (const type of ["step", "calc", "python", "math", "diagram"]) expect(supportsAlignment(type)).toBe(false);
    for (const type of ["callout", "paragraph", "heading", "image", "video", "table", "file", "audio"]) {
      expect(supportsAlignment(type)).toBe(true);
    }
  });
});
