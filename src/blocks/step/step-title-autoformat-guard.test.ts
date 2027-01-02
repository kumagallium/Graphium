// @vitest-environment jsdom
// ステップの題を「＃」や「1.」で始めても、ステップの枠が見出しやリストに化けないこと
import { afterEach, describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, createBlockSpec, defaultBlockSpecs } from "@blocknote/core";
import { fullWidthHeadingExtension } from "../../base/full-width-heading";
import { stepTitleAutoformatGuardExtension } from "./step-title-autoformat-guard";

const step = createBlockSpec(
  { type: "step", propSchema: {}, content: "inline" },
  {
    render: () => {
      const dom = document.createElement("div");
      return { dom, contentDOM: dom };
    },
  },
)();
const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, step } as any });
const mounted: any[] = [];

/** 題に mark を打ってから空白を打つ。打ったあとのブロックの種類を返す */
function typeMark(type: "step" | "paragraph", mark: string): string {
  const editor = BlockNoteEditor.create({
    schema,
    initialContent: [{ id: "a", type, content: mark }] as any,
    extensions: [fullWidthHeadingExtension, stepTitleAutoformatGuardExtension],
  } as any) as any;
  const el = document.createElement("div");
  document.body.append(el);
  editor.mount(el);
  mounted.push(editor);
  editor.setTextCursorPosition("a", "end");
  const view = editor.prosemirrorView;
  const { from, to } = view.state.selection;
  const insert = () => view.state.tr.insertText(" ", from, to);
  if (!view.someProp("handleTextInput", (f: any) => f(view, from, to, " ", insert))) view.dispatch(insert());
  return editor.document[0].type;
}

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.unmount();
  document.body.innerHTML = "";
});

describe("ステップの題の自動変換よけ", () => {
  it.each(["#", "＃", "＃＃", "1.", "-"])("「%s」＋空白でもステップのまま", (mark) => {
    expect(typeMark("step", mark)).toBe("step");
  });
  it("ふつうの行では、全角の「＃」でも見出しになる", () => {
    expect(typeMark("paragraph", "＃")).toBe("heading");
  });
});
