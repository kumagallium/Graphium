// @vitest-environment jsdom
// 欄の操作とキー操作で、中身が失われない・ほかのステップに波及しないこと

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import { StepBlock } from "./view";
import { computeStepFields } from "./step-fields";
import * as A from "./step-fields-actions";
import { setStepHiddenTables, stepHiddenTablesExtension } from "./step-fields-hidden-plugin";

const t = (text: string, styles: Record<string, string> = {}) => ({ type: "text", text, styles });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [t(c)]) })) },
});
const step = (children: any[], id = "s") => ({ id, type: "step", content: "焼く", children });

function setup(blocks: any[], initialLabels: [string, string][] = []) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: blocks,
    extensions: [stepHiddenTablesExtension],
  });
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  const labels = new Map(initialLabels);
  const ctx: A.FieldsContext = {
    editor,
    stepId: "s",
    labels: () => labels,
    setLabel: (i, l) => labels.set(i, l),
    nameColumn: "名前",
  };
  const fields = () => computeStepFields({ doc: editor.document, labels, stepId: "s" });
  return { editor, ctx, fields };
}

/** 文書を「種類 中身」の行にする（子は字下げ） */
function dump(blocks: any[], depth = 0): string[] {
  return blocks.flatMap((b) => {
    const body =
      b.type === "table"
        ? b.content.rows.map((r: any) => r.cells.map((c: any) => (c.content ?? c).map((x: any) => x.text).join("")).join("|")).join(" / ")
        : (Array.isArray(b.content) ? b.content : []).map((c: any) => c.text ?? c.type).join("");
    return [`${"  ".repeat(depth)}${b.type} ${body}`.trimEnd(), ...dump(b.children ?? [], depth + 1)];
  });
}
/** 時間でまとまる取り消しを分ける */
const pause = () => new Promise((r) => setTimeout(r, 600));

describe("欄から足すとき、書いてある中身を消さない", () => {
  it("リンクだけの段落は置き換えない", () => {
    const link = { type: "link", href: "https://example.com/sds", content: [t("安全データ")] };
    const { editor, ctx } = setup([step([{ type: "paragraph", content: [link] }])]);
    A.addEntity(ctx, "material", "NaCl");
    expect(dump(editor.document).slice(0, 3)).toEqual(["step 焼く", "  paragraph link", "  table 名前 / NaCl"]);
  });

  it("字下げの子を持つ空の段落は置き換えない", () => {
    const { editor, ctx } = setup([step([{ type: "paragraph", children: [{ type: "bulletListItem", content: "大事なメモ" }] }])]);
    A.addCondition(ctx, "温度", "900");
    expect(dump(editor.document)).toContain("    bulletListItem 大事なメモ");
  });

  it("名前が空でも値のある行は上書きしない。全部空の行は使い回す", () => {
    const { editor, ctx } = setup(
      [step([table("m", [["名前", "量"], ["A", "1 g"], ["", "5 g"], ["", ""]])])],
      [["m", "material"]],
    );
    A.addEntity(ctx, "material", "C");
    expect(dump(editor.document)).toContain("  table 名前|量 / A|1 g / |5 g / C|");
  });
});

describe("条件", () => {
  it("値の空な条件も名前を出し、1 つ消してもほかの項目名は残す", () => {
    const { editor, ctx, fields } = setup(
      [step([table("c", [["温度", "時間", "雰囲気"], ["900", "", ""]])])],
      [["c", "attribute"]],
    );
    expect(fields().conditions.map((c) => [c.name, c.value])).toEqual([["温度", "900"], ["時間", ""], ["雰囲気", ""]]);
    A.removeCondition(ctx, fields().conditions[0]);
    expect(dump(editor.document)).toContain("  table 時間|雰囲気 / |");
    A.removeCondition(ctx, fields().conditions[0]);
    A.removeCondition(ctx, fields().conditions[0]);
    expect(dump(editor.document).some((l) => l.includes("table"))).toBe(false);
  });

  it("同じ名前は、値が空なら値を入れ、値があれば変えない", () => {
    const { ctx, fields } = setup([step([table("c", [["温度", "時間"], ["900", ""]])])], [["c", "attribute"]]);
    expect(A.addCondition(ctx, "時間", "2 h")).toBe("done");
    expect(A.addCondition(ctx, "温度", "950")).toBe("exists");
    expect(fields().conditions.map((c) => c.value)).toEqual(["900", "2 h"]);
    expect(A.renameCondition(ctx, fields().conditions[1], "温度")).toBe("exists");
    expect(fields().conditions.map((c) => c.name)).toEqual(["温度", "時間"]);
  });

  it("段階の列を、ある名前には変えない", () => {
    const { ctx, fields } = setup(
      [step([table("c", [["温度", "時間"], ["600", "1"], ["900", "2"]])])],
      [["c", "attribute"]],
    );
    expect(A.renameStageColumn(ctx, "c", 1, "温度")).toBe("exists");
    expect(A.addStageColumn(ctx, fields().stages!, "時間", "3")).toBe("exists");
    expect(fields().stages!.headers).toEqual(["温度", "時間"]);
  });
});

describe("印だけの物に項目を足す", () => {
  const marks = (values: string[]) => {
    const content: any[] = [t("NaCl", { inlineMaterial: "e1" })];
    values.forEach((v, i) => content.push(t(" と "), t(v, { inlineAttribute: `v${i}@e1` })));
    return step([{ id: "p", type: "paragraph", content }]);
  };

  it("本文の印は動かさず、足した項目だけを表に書く。欄では同じ行に並ぶ", () => {
    const values = ["3 g", "2 g", "純度: 99%", "ロット: A1", "粒径: 1 um", "型番: X", "混合比 1:3"];
    const { editor, ctx, fields } = setup([marks(values)]);
    const prose = JSON.stringify(editor.getBlock("p").content);
    A.addEntityParam(ctx, fields().used[0], "量", "5 g");
    expect(JSON.stringify(editor.getBlock("p").content)).toBe(prose);
    expect(dump(editor.document)).toContain("  table 名前|量 / NaCl|5 g");
    const f = fields();
    expect(f.used).toHaveLength(1);
    expect(f.below.used).toEqual([]);
    expect(f.used[0].extras.map((e) => e.value)).toEqual(["5 g"]);
    expect(f.used[0].attrs.map((a) => a.text)).toEqual(values);
  });
});

describe("欄の操作は ⌘Z 1 回で戻る", () => {
  it("表と本文にまたがる名前の変更", async () => {
    const { editor, ctx, fields } = setup(
      [step([table("m", [["名前"], ["NaCl"]]), { type: "paragraph", content: [t("NaCl", { inlineMaterial: "e1" }), t(" を加える")] }])],
      [["m", "material"]],
    );
    const before = dump(editor.document);
    await pause();
    A.renameEntityRow(ctx, fields().used[0], "KCl");
    editor.undo();
    expect(dump(editor.document)).toEqual(before);
  });
});

describe("× で外す印は、そのステップの中だけ", () => {
  it("ほかのステップと、入れ子のステップの同じ印は残す", () => {
    const marked = (id: string) => ({ id, type: "paragraph", content: [t("試料A", { inlineMaterial: "e1" })] });
    const { editor, ctx, fields } = setup([step([marked("p"), step([marked("n")], "nested")]), step([marked("q")], "s2")]);
    A.removeEntityRow(ctx, fields().used[0]);
    expect(editor.getBlock("p").content[0].styles).toEqual({});
    expect(editor.getBlock("n").content[0].styles).toEqual({ inlineMaterial: "e1" });
    expect(editor.getBlock("q").content[0].styles).toEqual({ inlineMaterial: "e1" });
  });
});

describe("隠した表の隣の Backspace / Delete", () => {
  function press(blocks: any[], key: string, target: string, where: "start" | "end", hide = ["m", "o"]) {
    const { editor } = setup(blocks, [["m", "material"], ["o", "output"]]);
    const tiptap = editor._tiptapEditor;
    setStepHiddenTables(tiptap.view, "s", hide);
    editor.setTextCursorPosition(target, where);
    const before = dump(editor.document);
    tiptap.commands.keyboardShortcut(key);
    return { editor, before, after: dump(editor.document) };
  }
  const m = table("m", [["名前"], ["A"]]);
  const o = table("o", [["名前"], ["B"]]);
  const p = (id: string, text: string) => ({ id, type: "paragraph", content: text });

  it("前に見える文章があれば、表を飛ばしてつなげる。1 回で戻る", () => {
    const { editor, before, after } = press([step([p("a", "前"), m, p("p", "後"), p("q", "次"), o])], "Backspace", "p", "start");
    expect(after).toEqual(["step 焼く", "  paragraph 前後", "  table 名前 / A", "  paragraph 次", "  table 名前 / B"]);
    editor.undo();
    expect(dump(editor.document)).toEqual(before);
  });

  it("前に見える文章が無ければ何もしない（後ろの中身もステップに残る）", () => {
    for (const second of [p("p", ""), p("p", "一段落目")]) {
      const { before, after } = press([step([m, second, p("q", "二段落目"), o])], "Backspace", "p", "start");
      expect(after).toEqual(before);
    }
  });

  it("ステップの外の段落からも、隠した表は消えない", () => {
    const { after } = press([step([p("a", "前"), m]), p("p", "外")], "Backspace", "p", "start");
    expect(after).toEqual(["step 焼く", "  paragraph 前外", "  table 名前 / A"]);
  });

  it("隠した表の直前の Delete は何もしない", () => {
    for (const first of [p("p", "本文"), p("p", "")]) {
      const { before, after } = press([step([first, m])], "Delete", "p", "end");
      expect(after).toEqual(before);
    }
  });

  it("「表で開く」の間は標準の動きのまま", () => {
    const { after, before } = press([step([m, p("p", "")])], "Backspace", "p", "start", []);
    expect(after).not.toEqual(before);
  });
});
