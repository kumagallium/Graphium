import { describe, expect, it } from "vitest";
import { trailingComment } from "../../blocks/calc/table-view";
import { translateWorkbook } from "./translate";
import type { PlanColumn, PlanSheet } from "./plan";

const col = (letter: string, name: string, formula?: string, exceptions: PlanColumn["rule"] extends infer R ? (R extends { exceptions: infer E } ? E : never) : never = []): PlanColumn => ({
  letter,
  name,
  unit: "",
  ...(formula ? { rule: { formula, rows: 3, exceptions } } : {}),
});
const sheet = (name: string, columns: PlanColumn[]): PlanSheet => ({ name, columns, excelRows: [3, 4], cells: [], readsSheets: [] });

describe("Excel の式を計算ブロックに訳す", () => {
  const density = sheet("密度", [
    col("A", "試料名"),
    col("B", "厚さ 1"),
    col("C", "厚さ 2"),
    col("D", "平均厚さ", "AVERAGE(B{r}:C{r})"),
    col("E", "重さ"),
    col("F", "密度", "E{r}/((D{r}/2)^2*PI()*D{r})*1000"),
  ]);
  const sound = sheet("音速", [
    col("A", "試料名", "密度!A{r}"),
    col("B", "厚さ", "密度!D{r}"),
    col("C", "時間"),
    col("D", "音速", "2*B{r}/C{r}*1000"),
    col("E", "θ", "6.62607E-34/1.38066E-23*SQRT(D{r})*10^9", [{ row: 1, formula: "D{r}" }]),
  ]);

  it("AVERAGE・PI・別シートの同じ行・依存の順を訳す", () => {
    const t = translateWorkbook([density, sound]);
    expect(t.untranslated).toEqual([]);
    expect(t.source.split("\n").filter((l) => !l.startsWith("#"))).toEqual([
      't1_D = rowmean(col("密度", "厚さ 1"), col("密度", "厚さ 2"))  # 平均厚さ',
      't1_F = col("密度", "重さ") / ((t1_D / 2) ^ 2 * pi * t1_D) * 1000  # 密度',
      't2_A = col("密度", "試料名")  # 試料名',
      "t2_B = t1_D  # 厚さ",
      't2_D = 2 * t2_B / col("音速", "時間") * 1000  # 音速',
      "t2_E = 6.62607e-34 / 1.38066e-23 * sqrt(t2_D) * 10 ^ 9  # θ",
    ]);
    expect(t.source).toContain("# 音速 / θ — rows 1 used another formula in Excel");
    expect(t.columns.map((c) => `${c.sheet}/${c.column}=${c.variable}`)).toContain("密度/密度=t1_F");
  });

  it("列名は式の右の注釈に書き、別のシートと同じ名前ならシート名を付ける", () => {
    const t = translateWorkbook([
      sheet("A", [col("A", "x"), col("B", "Weight\n(g)", "A{r}*2"), col("C", "Loss", "A{r}+1")]),
      sheet("B", [col("A", "x"), col("B", "Weight (g)", "A{r}*3")]),
    ]);
    expect(t.source.split("\n").map(trailingComment)).toEqual(["A / Weight (g)", "Loss", "B / Weight (g)"]);
  });

  it("訳せない式（ほかの行・固定したセル・知らない関数）と、それに頼る列は訳さずに理由を返す", () => {
    const t = translateWorkbook([
      sheet("s", [
        col("A", "x"),
        col("B", "前の行との差", "A{r}-A{r-1}"),
        col("C", "固定", "A{r}*$A$1"),
        col("D", "IF", "IF(A{r}>1,1,0)"),
        col("E", "頼る", "B{r}*2"),
        col("F", "ok", "LOG10(A{r})"),
      ]),
    ]);
    expect(t.untranslated.map((u) => u.letter).sort()).toEqual(["B", "C", "D", "E"]);
    expect(t.source).toContain('t1_F = log10(col("s", "x"))');
  });
});
