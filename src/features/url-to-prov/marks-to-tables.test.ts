import { describe, expect, it } from "vitest";
import { computeStepFields, MAX_PARAM_COLUMNS } from "../../blocks/step/step-fields";
import { extractTableCellText, tableRowIdentityOfCell } from "../../lib/table-row-identity";
import { generateProvDocument } from "../prov-generator/generator";
import { buildProvNoteDocument, type ProvSpan } from "./prov-note-builder";

/** 1 ステップ・1 段落の抽出結果を組み立てる */
function build(content: ProvSpan[], extra: any[] = []) {
  const doc = buildProvNoteDocument({
    title: "x",
    sourceFetchedAt: "2026-12-23T00:00:00.000Z",
    blocks: [
      { text: "Annealing", blockType: "heading", level: 2, role: "procedure", stepId: "a" },
      { blockType: "paragraph", content },
      ...extra,
    ],
  });
  const page = doc.pages[0];
  const step: any = page.blocks.find((b: any) => b.type === "step");
  const grid = (label: string): string[][] | undefined => {
    const table = step.children.find((c: any) => c.type === "table" && page.labels[c.id] === label);
    return table?.content.rows.map((r: any) => r.cells.map(extractTableCellText));
  };
  const para = step.children.find((c: any) => c.type === "paragraph");
  const fields = computeStepFields({
    doc: page.blocks,
    labels: new Map(Object.entries(page.labels)) as Map<string, string>,
    stepId: step.id,
  });
  return { page, step, grid, para, text: para.content.map((c: any) => c.text).join(""), fields };
}

describe("抽出の印をステップの表へ移す", () => {
  it("材料・道具・条件・できたものが表に入り、文章は印の無い普通の文になる", () => {
    const { grid, text, para, fields } = build([
      { text: "Anneal the " },
      { text: "Cu2S film", role: "material" },
      { text: " (" },
      { text: "thickness: 200 nm", role: "attribute" },
      { text: ") in a " },
      { text: "furnace", role: "tool" },
      { text: " at " },
      { text: "substrate_temperature: 350 °C", role: "attribute", attachTo: "activity" },
      { text: " to obtain the " },
      { text: "annealed film", role: "output" },
      { text: "." },
    ]);
    expect(grid("material")).toEqual([["Name", "thickness"], ["Cu2S film", "200 nm"]]);
    expect(grid("tool")).toEqual([["Name"], ["furnace"]]);
    expect(grid("attribute")).toEqual([["substrate temperature"], ["350 °C"]]);
    expect(grid("output")).toEqual([["Name"], ["annealed film"]]);
    expect(text).toBe(
      "Anneal the Cu2S film (thickness 200 nm) in a furnace at substrate temperature 350 °C to obtain the annealed film.",
    );
    expect(para.content.every((c: any) => Object.keys(c.styles).length === 0)).toBe(true);
    // 表は欄に収まり、本文では隠れる
    expect(fields.hiddenTableIds).toHaveLength(4);
  });

  it("項目名の無い値を持つ物は、値の持ち主が変わらないよう物ごと印のまま残す", () => {
    const { grid, fields, text } = build([
      { text: "NaCl", role: "material" },
      { text: " " },
      { text: "5 g", role: "attribute" },
      { text: " と " },
      { text: "KCl", role: "material" },
    ]);
    expect(grid("material")).toEqual([["Name"], ["KCl"]]);
    expect(fields.used.find((r) => r.name === "NaCl")?.attrs.map((a) => a.text)).toEqual(["5 g"]);
    expect(fields.conditions).toEqual([]);
    expect(text).toBe("NaCl 5 g と KCl");
  });

  it("同じ項目が重なる物・欄に入らない数の項目を持つ物も、値を落とさず印のまま残す", () => {
    const many = Array.from({ length: MAX_PARAM_COLUMNS + 1 }, (_, i): ProvSpan => ({ text: `k${i}: ${i}`, role: "attribute" }));
    const { grid, fields } = build([
      { text: "A", role: "material" },
      { text: "x: 1", role: "attribute" },
      { text: "x: 2", role: "attribute" },
    ], [{ blockType: "paragraph", content: [{ text: "B", role: "material" }, ...many] }]);
    expect(grid("material")).toBeUndefined();
    expect(fields.used.map((r) => [r.name, r.attrs.length])).toEqual([["A", 2], ["B", MAX_PARAM_COLUMNS + 1]]);
  });

  it("同じ項目で値が違う 2 つ目の条件は印のまま残し、同じ値はまとめる", () => {
    const at = (text: string): ProvSpan => ({ text, role: "attribute", attachTo: "activity" });
    const { grid, fields, text } = build([at("温度: 350 °C"), { text: "、" }, at("温度: 350 °C"), { text: "、" }, at("温度: 500 °C")]);
    expect(grid("attribute")).toEqual([["温度"], ["350 °C"]]);
    expect(fields.conditions.map((c) => c.value)).toEqual(["350 °C", "500 °C"]);
    expect(text).toBe("温度 350 °C、温度 350 °C、温度: 500 °C");
  });

  it("行には永続の ID が付き、同じ物を 2 回書いても 1 行になる", () => {
    const { step, grid } = build([{ text: "NaCl", role: "material" }, { text: " + " }, { text: "NaCl", role: "material" }]);
    expect(grid("material")).toEqual([["Name"], ["NaCl"]]);
    expect(tableRowIdentityOfCell(step.children[0].content.rows[1].cells[0])).toMatch(/^row_/);
  });

  it("同じステップに別々に書いた同名の物は、値を混ぜないよう印のまま残す", () => {
    const { grid, fields } = build([
      { text: "Si", role: "material" },
      { text: "purity: 5N", role: "attribute" },
      { text: " and seed " },
      { text: "Si", role: "material" },
      { text: "mass: 1 g", role: "attribute" },
    ]);
    expect(grid("material")).toBeUndefined();
    expect(fields.used[0].markIds).toHaveLength(2);
  });

  it("受け渡した物の値が作った側と違っても、来歴では 1 つの物のまま", () => {
    const { page } = build(
      [{ text: "powder", role: "output" }, { text: "mass: 1 g", role: "attribute" }],
      [
        { text: "Pressing", blockType: "heading", level: 2, role: "procedure", stepId: "b", dependsOn: ["a"] },
        {
          blockType: "paragraph",
          content: [{ text: "powder", role: "material", derivedFrom: "a" }, { text: "mass: 0.5 g", role: "attribute" }],
        },
      ],
    );
    const graph = generateProvDocument({
      blocks: page.blocks,
      labels: new Map(Object.entries(page.labels)) as any,
      links: page.provLinks as any,
    })["@graph"];
    expect(graph.filter((n) => n["rdfs:label"] === "powder")).toHaveLength(1);
  });

  it("書くものが無いステップには表を作らない", () => {
    const { step } = build([{ text: "Wait." }]);
    expect(step.children.map((c: any) => c.type)).toEqual(["paragraph"]);
  });
});
