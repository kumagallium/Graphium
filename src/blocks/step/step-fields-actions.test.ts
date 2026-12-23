// @vitest-environment jsdom
// 欄からの書き込みと、表を隠す装飾を実際のエディタで確かめる

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import { StepBlock } from "./view";
import { computeStepFields } from "./step-fields";
import { addCondition, addEntity, renameEntityRow, setEntityValue, type FieldsContext } from "./step-fields-actions";
import { createStepHiddenTablesPlugin, stepHiddenTablesKey, setStepHiddenTables, visibleDecorations } from "./step-fields-hidden-plugin";
import { EditorState, TextSelection } from "prosemirror-state";

function setup() {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: [{ id: "s", type: "step", content: "焼く", children: [{ type: "paragraph" }] }] as any,
  });
  editor.mount(document.createElement("div"));
  const labels = new Map<string, string>();
  const ctx: FieldsContext = {
    editor,
    stepId: "s",
    labels: () => labels,
    setLabel: (id, label) => labels.set(id, label),
    nameColumn: "名前",
    amountColumn: "量",
  };
  const fields = () => computeStepFields({ doc: editor.document, labels, stepId: "s" });
  return { editor, ctx, fields };
}

describe("欄からの書き込み", () => {
  it("表が無ければ作ってラベルを付け、書く行は残す。値を足すと「量」の列ができる", () => {
    const { editor, ctx, fields } = setup();
    addEntity(ctx, "material", "混合粉", "");
    const types = editor.document[0].children.map((c: any) => c.type);
    expect(types).toEqual(["table", "paragraph"]);
    setEntityValue(ctx, fields().used[0], "14 g");
    expect(fields().used.map((r) => [r.name, r.value])).toEqual([["混合粉", "14 g"]]);
    expect(fields().usedUnits).toEqual(["量"]);
    renameEntityRow(ctx, fields().used[0], "原料粉");
    expect(fields().used[0].name).toBe("原料粉");
  });

  it("条件を 2 つ足すと 1 つの表の列になり、⌘Z で戻る", () => {
    const { editor, ctx, fields } = setup();
    addCondition(ctx, "温度", "900 ℃");
    addCondition(ctx, "時間", "12 時間");
    expect(fields().conditions.map((c) => [c.name, c.value])).toEqual([["温度", "900 ℃"], ["時間", "12 時間"]]);
    expect(fields().hiddenTableIds).toHaveLength(1);
    editor.undo();
    expect(fields().conditions.length).toBeLessThan(2);
  });

  it("表を隠す装飾は文書を変えず、カーソルが中にある表は隠さない", () => {
    const { editor, ctx, fields } = setup();
    addEntity(ctx, "material", "A", "");
    const view = editor.prosemirrorView;
    const plugin = createStepHiddenTablesPlugin();
    view.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, plugin] }));
    const before = JSON.stringify(editor.document);
    let changed = 0;
    editor.onChange(() => (changed += 1));
    setStepHiddenTables(view, "s", fields().hiddenTableIds);
    expect(JSON.stringify(editor.document)).toBe(before);
    expect(changed).toBe(0);
    expect(stepHiddenTablesKey.getState(view.state)!.decorations.find()).toHaveLength(1);

    let inTable = -1;
    view.state.doc.descendants((node: any, pos: number) => {
      if (inTable < 0 && node.type.name === "tableParagraph") inTable = pos + 1;
    });
    const state: EditorState = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, inTable)));
    expect(visibleDecorations(state)!.find()).toHaveLength(0);

    // ステップが消えたら、隠す指定も残らない
    editor.removeBlocks(["s"]);
    expect(stepHiddenTablesKey.getState(view.state)!.byStep.size).toBe(0);
  });
});
