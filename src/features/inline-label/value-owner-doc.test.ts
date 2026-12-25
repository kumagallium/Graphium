// @vitest-environment jsdom
// 印を付けたときの付き先を、実際のエディタの文書で確かめる

import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { TextSelection } from "prosemirror-state";
import { inlineLabelStyleSpecs } from "./styles";
import { StepBlock } from "../../blocks/step/view";
import { computeStepFields } from "../../blocks/step/step-fields";
import { toggleInlineLabelForSelection, type InlineLabelKey } from "./shortcuts";
import { readValueOwner, resetValueOwner, setValueOwner } from "./value-owner-doc";
import { regenInlineEntitiesInBlocks } from "./regen-on-paste";
import { parseAttributeBinding } from "./attribute-binding";

function setup(children: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: [{ id: "s", type: "step", content: "混ぜる", children }] as any,
  });
  editor.mount(document.createElement("div"));

  const find = (text: string) => {
    let at = -1;
    editor.prosemirrorState.doc.descendants((node: any, pos: number) => {
      if (!node.isTextblock || at >= 0) return at < 0;
      const i = node.textContent.indexOf(text);
      if (i >= 0) at = pos + 1 + i;
      return false;
    });
    return at;
  };
  const mark = (label: InlineLabelKey, text: string) => {
    const from = find(text);
    editor.transact((tr: any) => tr.setSelection(TextSelection.create(tr.doc, from, from + text.length)));
    toggleInlineLabelForSelection(editor, label);
  };
  const fields = () => {
    const f = computeStepFields({ doc: editor.document, labels: new Map(), stepId: "s" });
    return {
      ...Object.fromEntries([...f.used, ...f.made].map((r) => [r.name, r.attrs.map((a) => a.text)])),
      条件: f.conditions.map((c) => c.value),
    } as Record<string, string[]>;
  };
  const valueId = (text: string) => {
    let id = "";
    editor.prosemirrorState.doc.descendants((node: any) => {
      const m = node.marks?.find((x: any) => x.type.name === "inlineAttribute");
      if (m && node.text === text) id = parseAttributeBinding(m.attrs.stringValue).entityId;
    });
    return id;
  };
  const ownerName = (text: string) => {
    const info = readValueOwner(editor.prosemirrorState.doc, find(text) + 1, valueId(text))!;
    return info.options.find((o) => o.entityId === info.owner)?.text ?? info.owner;
  };
  return { editor, mark, fields, valueId, ownerName };
}

const SENTENCE = "TiO2 を 5 g と BaCO3 を 12 g、乳鉢で 30 分 混ぜて";
const p = (content: any, children: any[] = [], id?: string) => ({ ...(id ? { id } : {}), type: "paragraph", content, children });
const RIGHT = { TiO2: ["5 g"], BaCO3: ["12 g"], 乳鉢: [], 条件: ["30 分"] };
const pause = () => new Promise((r) => setTimeout(r, 600));

describe("印を付けたときの付き先", () => {
  it("書いた順に付けると、量は原料・時間は条件に入る", () => {
    const { mark, fields } = setup([p(SENTENCE)]);
    for (const [label, text] of [["material", "TiO2"], ["attribute", "5 g"], ["material", "BaCO3"], ["attribute", "12 g"], ["tool", "乳鉢"], ["attribute", "30 分"]] as const) mark(label, text);
    expect(fields()).toEqual(RIGHT);
  });

  it("値を先に付けても、物を付けたときに決め直す", () => {
    const { mark, fields } = setup([p(SENTENCE)]);
    for (const text of ["5 g", "12 g", "30 分"]) mark("attribute", text);
    expect(fields()).toEqual({ 条件: ["5 g", "12 g", "30 分"] });
    for (const [label, text] of [["material", "TiO2"], ["material", "BaCO3"], ["tool", "乳鉢"]] as const) mark(label, text);
    expect(fields()).toEqual(RIGHT);
  });

  it("人が選んだ付き先は、あとから物を付けても変えない。自動に戻せる", () => {
    const { editor, mark, fields, valueId, ownerName } = setup([p(SENTENCE)]);
    mark("material", "TiO2");
    mark("attribute", "12 g");
    setValueOwner(editor, valueId("12 g"), "activity");
    mark("material", "BaCO3");
    expect(fields()).toEqual({ TiO2: [], BaCO3: [], 条件: ["12 g"] });
    resetValueOwner(editor, valueId("12 g"));
    expect(ownerName("12 g")).toBe("BaCO3");
  });

  it("物の印を外すと、付いていた値は近い物に移らず決め直される", () => {
    const { mark, fields } = setup([p(SENTENCE)]);
    for (const [label, text] of [["material", "BaCO3"], ["attribute", "12 g"], ["tool", "乳鉢"]] as const) mark(label, text);
    mark("material", "BaCO3");
    expect(fields()).toEqual({ 乳鉢: [], 条件: ["12 g"] });
  });

  it("取り消し 1 回で、印と決め直しがまとめて戻る", async () => {
    const { editor, mark } = setup([p(SENTENCE)]);
    mark("attribute", "12 g");
    await pause();
    const before = JSON.stringify(editor.document);
    mark("material", "BaCO3");
    expect(JSON.stringify(editor.document)).not.toBe(before);
    editor.undo();
    expect(JSON.stringify(editor.document)).toBe(before);
  });

  it("箇条書きの下の値は、上の行の物に付く。装置の下の温度は条件", () => {
    const { mark, fields } = setup([p("強力粉", [p("300 g")]), p("電気炉", [p("900 ℃")])]);
    for (const [label, text] of [["material", "強力粉"], ["attribute", "300 g"], ["tool", "電気炉"], ["attribute", "900 ℃"]] as const) mark(label, text);
    expect(fields()).toEqual({ 強力粉: ["300 g"], 電気炉: [], 条件: ["900 ℃"] });
  });
});

describe("付き先の書かれていない古い値", () => {
  const old = (id = "old") => p([
    { type: "text", text: "BaCO3", styles: { inlineMaterial: "ent_b" } },
    { type: "text", text: " を ", styles: {} },
    { type: "text", text: "12 g", styles: { inlineAttribute: "ent_v" } },
    { type: "text", text: "、", styles: {} },
    { type: "text", text: "乳鉢", styles: { inlineTool: "ent_t" } },
    { type: "text", text: "で 30 分", styles: {} },
  ], [], id);

  it("同じ段落に印を足しても読み方を変えず、一覧には図と同じ付き先を出す", () => {
    const { mark, fields, ownerName } = setup([old()]);
    expect(ownerName("12 g")).toBe("乳鉢");
    mark("attribute", "30 分");
    expect(fields()).toEqual({ BaCO3: [], 乳鉢: ["12 g"], 条件: ["30 分"] });
  });

  it("写しても、古い値の読み方は変わらない", () => {
    const { editor, fields } = setup([old()]);
    regenInlineEntitiesInBlocks(editor, new Set(["old"]));
    expect(fields()).toEqual({ BaCO3: [], 乳鉢: ["12 g"], 条件: [] });
  });
});

describe("写したときの付き先", () => {
  const copied = p([
    { type: "text", text: "BaCO3", styles: { inlineMaterial: "ent_b" } },
    { type: "text", text: " を ", styles: {} },
    { type: "text", text: "12 g", styles: { inlineAttribute: "ent_v@ent_b" } },
    { type: "text", text: "、", styles: {} },
    { type: "text", text: "乳鉢", styles: { inlineTool: "ent_t" } },
    { type: "text", text: "で ", styles: {} },
    { type: "text", text: "30 分", styles: { inlineAttribute: "ent_w@activity" } },
    { type: "text", text: " と ", styles: {} },
    { type: "text", text: "1 g", styles: { inlineAttribute: "ent_x@ent_outside" } },
  ], [], "copy");

  it("一緒に写した物へ付け替え、条件は条件のまま、外の物の値は条件にする", () => {
    const { editor, fields } = setup([copied]);
    regenInlineEntitiesInBlocks(editor, new Set(["copy"]));
    expect(fields()).toEqual({ BaCO3: ["12 g"], 乳鉢: [], 条件: ["30 分", "1 g"] });
    expect(JSON.stringify(editor.document)).not.toContain("ent_b");
  });
});
