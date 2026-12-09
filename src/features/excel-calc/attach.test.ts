// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { attachTranslatedCalc, promptForLeftColumns } from "./attach";
import { buildCalcNoteDocument } from "./note";
import type { PlanColumn, PlanSheet } from "./plan";

const t = (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key);

const col = (letter: string, name: string, formula?: string): PlanColumn => ({
  letter,
  name,
  unit: "",
  ...(formula ? { rule: { formula, rows: 3, exceptions: [] } } : {}),
});

// 3 行: 2 倍の列は全行で合う。合計の列は 3 行目だけ入力が空なのに値がある（手で書いた値）。
// 差の列は 2 行目で Excel の値と違う。前の行を読む列は訳せない
const sheet: PlanSheet = {
  name: "測定",
  columns: [col("A", "x"), col("B", "y"), col("C", "2倍", "A{r}*2"), col("D", "合計", "A{r}+B{r}"), col("E", "差", "A{r}-B{r}"), col("F", "前との差", "A{r}-A{r-1}")],
  excelRows: [2, 3, 4],
  cells: [
    ["1", "10", "2", "11", "-9", ""],
    ["2", "20", "4", "22", "999", "1"],
    ["3", "", "6", "33", "", "1"],
  ],
  readsSheets: [],
};

describe("訳した計算ブロックをノートに足す", () => {
  it("合った列だけ書き戻し、手で書いた値の列は残し、合わない・訳せない列をチャットに任せる", async () => {
    const doc = buildCalcNoteDocument([sheet], { title: "x", sourceFileId: "f", sourceName: "x.xlsx", t });
    const outcome = await attachTranslatedCalc(doc, [sheet], { t, formulasHeading: "excelCalc.formulasHeading" });
    expect(outcome).toMatchObject({ added: true, translated: 3, matched: 1, uncomputable: 1 });
    expect(outcome.left.map((l) => l.column).sort()).toEqual(["前との差", "差"]);

    const blocks = doc.pages[0].blocks as any[];
    const calcAt = blocks.findIndex((b) => b.type === "calc");
    const formulasAt = blocks.findIndex((b) => b.type === "heading" && b.content[0]?.text === "excelCalc.formulasHeading");
    // 計算ブロックは「Excel の式」の見出しより前
    expect(calcAt).toBeGreaterThan(0);
    expect(calcAt).toBeLessThan(formulasAt);
    const calc = blocks[calcAt];
    const tableId = blocks.find((b) => b.type === "table").id;
    expect(JSON.parse(calc.props.targets)).toEqual({ t1_C: { tableBlockId: tableId, column: "2倍" } });
    expect(calc.props.source).toContain('t1_C = col("測定", "x") * 2');

    const prompt = promptForLeftColumns(outcome.left, t);
    expect(prompt).toContain("測定 / 前との差 (Excel F)");
  });

  it("任せる列が無ければ、チャットには頼まない", () => {
    expect(promptForLeftColumns([], t)).toBeNull();
  });
});
