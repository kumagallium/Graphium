// @vitest-environment jsdom
// 欄からの書き込みと、表を隠す装飾を実際のエディタで確かめる

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import { StepBlock } from "./view";
import { computeStepFields } from "./step-fields";
import { generateProvDocument } from "../../features/prov-generator/generator";
import { addCondition, addEntity, addEntityParam, renameColumn, addStage, addStageColumn, removeCondition, removeEntityRow, renameEntityRow, type FieldsContext } from "./step-fields-actions";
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
  it("行を消すと表の行・列が消え、印は外れて文字は残る。⌘Z 1 回で戻る", () => {
    const { editor, ctx, fields } = setup();
    addEntity(ctx, "material", "A");
    addEntity(ctx, "material", "B");
    addCondition(ctx, "温度", "900");
    const line = editor.document[0].children.find((c: any) => c.type === "paragraph");
    editor.updateBlock(line.id, {
      content: [
        { type: "text", text: "A", styles: { inlineMaterial: "ent_a" } },
        { type: "text", text: "3 g", styles: { inlineAttribute: "ent_v@ent_a" } },
      ],
    });
    const before = JSON.stringify(editor.document);
    removeEntityRow(ctx, fields().used[0]);
    expect(fields().used.map((r) => r.name)).toEqual(["B"]);
    expect(fields().conditions.map((c) => c.name)).toEqual(["温度"]);
    expect(editor.document[0].children.find((c: any) => c.id === line.id).content.map((c: any) => c.text).join("")).toBe("A3 g");
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
    removeCondition(ctx, fields().conditions[0]);
    expect(fields().conditions).toEqual([]);
    expect(editor.document[0].children.filter((c: any) => c.type === "table")).toHaveLength(1);
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
  });

  it("段階と、段階の表の項目は、それぞれ ⌘Z 1 回で戻る", async () => {
    const { editor, ctx, fields } = setup();
    // 取り消しの単位は時間でまとまるので、人の操作の間隔を空ける
    const pause = () => new Promise((r) => setTimeout(r, 600));
    addCondition(ctx, "温度", "600");
    await pause();
    let before = JSON.stringify(editor.document);
    addStage(ctx, fields().stageTableId!);
    expect(fields().stages?.rows).toEqual([["600"], [""]]);
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
    await pause();
    addStage(ctx, fields().stageTableId!);
    await pause();
    before = JSON.stringify(editor.document);
    addStageColumn(ctx, fields().stages!, "時間", "2");
    expect(fields().stages?.rows).toEqual([["600", "2"], ["", ""]]);
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
  });

  it("項目名を直す。同じ名前の列があれば変えない", () => {
    const { ctx, fields } = setup();
    addEntity(ctx, "material", "A");
    addEntityParam(ctx, fields().used[0], "量", "1 mL");
    const table = fields().used[0].table!.tableId;
    renameColumn(ctx, table, 1, "体積");
    expect(fields().used[0].extras.map((e) => e.name)).toEqual(["体積"]);
    renameColumn(ctx, table, 1, "名前");
    expect(fields().used[0].extras.map((e) => e.name)).toEqual(["体積"]);
  });

  it("項目を足すと列が増え、⌘Z 1 回で戻る", () => {
    const { editor, ctx, fields } = setup();
    addEntity(ctx, "material", "A");
    const before = JSON.stringify(editor.document);
    addEntityParam(ctx, fields().used[0], "純度", "99.9 %");
    expect(fields().used[0].extras).toEqual([{ colIndex: 1, name: "純度", value: "99.9 %" }]);
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
  });

  it("印だけの行に足すと表の行ができる。印は残り、値の印は列へ移り、PROV には 1 回だけ出る", () => {
    const { editor, ctx, fields } = setup();
    editor.updateBlock(editor.document[0].children[0].id, {
      content: [
        { type: "text", text: "混合粉", styles: { inlineMaterial: "ent_p" } },
        { type: "text", text: " ", styles: {} },
        { type: "text", text: "14 g", styles: { inlineAttribute: "ent_m@ent_p" } },
      ],
    });
    const before = JSON.stringify(editor.document);
    addEntityParam(ctx, fields().used[0], "純度", "99.9 %");
    const row = fields().used[0];
    expect(fields().used).toHaveLength(1);
    expect([row.name, row.markIds, row.attrs]).toEqual(["混合粉", ["ent_p"], []]);
    expect(row.extras.map((e) => e.value)).toEqual(["14 g", "99.9 %"]);
    expect(JSON.stringify(editor.document)).toContain('"text":"14 g","styles":{}');
    const prov = JSON.stringify(generateProvDocument({ blocks: editor.document, labels: ctx.labels(), links: [] }));
    // 値はエンティティの項目に 1 回ずつ（本文の文字はステップの説明文として別に残る）
    expect(prov.split('"graphium:純度":"99.9 %"')).toHaveLength(2);
    expect(prov.split("99.9 %")).toHaveLength(2);
    expect(prov.split('"graphium:量":"14 g"')).toHaveLength(2);
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
  });

  it("道具の表が無ければ作って tool のラベルを付ける", () => {
    const { ctx, fields } = setup();
    addEntity(ctx, "tool", "乳鉢");
    expect(fields().used.map((r) => [r.kind, r.name])).toEqual([["tool", "乳鉢"]]);
    expect(ctx.labels().get(fields().used[0].table!.tableId)).toBe("tool");
  });

  it("表が無ければ名前だけの表を作ってラベルを付け、書く行は残す", () => {
    const { editor, ctx, fields } = setup();
    addEntity(ctx, "material", "混合粉");
    expect(editor.document[0].children.map((c: any) => c.type)).toEqual(["table", "paragraph"]);
    expect(fields().used.map((r) => [r.name, r.extras, r.paramCount])).toEqual([["混合粉", [], 0]]);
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
    addEntity(ctx, "material", "A");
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

    // 外からは入れない（次の文章の行へ送る）
    let inTable = -1;
    let title = -1;
    view.state.doc.descendants((node: any, pos: number) => {
      if (inTable < 0 && node.type.name === "tableParagraph") inTable = pos + 1;
      if (title < 0 && node.type.name === "step") title = pos + 1;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, title)));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, inTable)));
    expect(view.state.selection.$head.parent.type.name).toBe("paragraph");
    // もともと中にいる表は、隠す指定が付いても隠さない
    setStepHiddenTables(view, "s", []);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, inTable)));
    setStepHiddenTables(view, "s", fields().hiddenTableIds);
    const state: EditorState = view.state;
    expect(state.selection.head).toBe(inTable);
    expect(visibleDecorations(state)!.find()).toHaveLength(0);

    // ステップが消えたら、隠す指定も残らない
    editor.removeBlocks(["s"]);
    expect(stepHiddenTablesKey.getState(view.state)!.byStep.size).toBe(0);
  });
});
