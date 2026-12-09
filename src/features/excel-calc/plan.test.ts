import { describe, expect, it } from "vitest";
import { describePlanForAi, hasFormulas, planWorkbook } from "./plan";
import type { WorkbookCell, WorkbookSheet } from "./workbook";

/** 行 → 列 → 値（"=…" は式。計算済みの値は "=式|値"） */
function sheet(name: string, rows: Record<number, Record<number, string>>, merges: WorkbookSheet["merges"] = []): WorkbookSheet {
  const cells = new Map<number, Map<number, WorkbookCell>>();
  let maxRow = 0;
  let maxCol = 0;
  for (const [r, cols] of Object.entries(rows)) {
    const m = new Map<number, WorkbookCell>();
    for (const [c, v] of Object.entries(cols)) {
      if (v.startsWith("=")) {
        const [f, value = ""] = v.slice(1).split("|");
        m.set(Number(c), { formula: f, value });
      } else m.set(Number(c), { value: v });
      maxCol = Math.max(maxCol, Number(c));
    }
    cells.set(Number(r), m);
    maxRow = Math.max(maxRow, Number(r));
  }
  return { name, cells, merges, maxRow, maxCol };
}

// 研究室のテンプレートの形: 見出し 2 段（結合＋番号＋単位）、下へコピーした式、空のテンプレート行
const density = sheet(
  "密度",
  {
    1: { 1: "試料名", 2: "厚さ", 5: "平均厚さ", 6: "重さ", 7: "密度" },
    2: { 2: "1", 3: "2", 4: "3", 5: "(mm)", 6: "(g)", 7: "(g/cm^3)" },
    3: { 1: "A", 2: "5", 3: "5", 4: "5", 5: "=AVERAGE(B3:D3)|5", 6: "2.5", 7: "=F3/E3|0.5" },
    4: { 1: "B", 2: "4", 3: "", 4: "6", 5: "=AVERAGE(B4:D4)|5", 6: "3", 7: "=F4/E4*1|0.6" },
    5: { 5: "=AVERAGE(B5:D5)|", 7: "=F5/E5|" },
  },
  [{ r1: 1, c1: 2, r2: 1, c2: 4 }, { r1: 1, c1: 1, r2: 2, c2: 1 }],
);
const sound = sheet("音速", {
  1: { 1: "試料名", 2: "格子定数", 3: "格子定数", 4: "時間" },
  2: { 2: "(nm)", 3: "(nm)" },
  3: { 1: "=密度!A3|A", 2: "1.2", 3: "1.3", 4: "2.8" },
  4: { 1: "=密度!A4|B", 2: "0.6", 3: "1.1", 4: "3.9" },
  9: { 2: "0.5", 4: "0.7" },
});

describe("Excel の計画", () => {
  const plans = planWorkbook([density, sound], { rowColumnName: "Excel の行" });
  const [d, s] = plans;
  // 先頭の「Excel の行」の列（読み合うシートだけに足す）を除いた列
  const cols = (p: typeof d) => p.columns.filter((c) => c.letter);

  it("見出しの段をつないで列名と単位にする（結合セルは範囲に広げる）", () => {
    expect(cols(d).map((c) => [c.letter, c.name, c.unit])).toEqual([
      ["A", "試料名", ""],
      ["B", "厚さ 1", ""],
      ["C", "厚さ 2", ""],
      ["D", "厚さ 3", ""],
      ["E", "平均厚さ", "mm"],
      ["F", "重さ", "g"],
      ["G", "密度", "g/cm^3"],
    ]);
  });

  it("同じ名前の列は番号で分ける（単位も同じとき）", () => {
    expect(cols(s).map((c) => c.name)).toEqual(["試料名", "格子定数 1", "格子定数 2", "時間"]);
  });

  it("下へコピーした式を列の規則にまとめ、形の違う行を例外にする", () => {
    expect(cols(d)[4].rule).toEqual({ formula: "AVERAGE(B{r}:D{r})", rows: 2, exceptions: [] });
    expect(cols(d)[6].rule?.formula).toBe("F{r}/E{r}");
    expect(cols(d)[6].rule?.exceptions).toEqual([{ row: 2, formula: "F{r}/E{r}*1" }]);
    expect(describePlanForAi(plans)).toContain('G "密度" (g/cm^3) = F{r}/E{r}');
    expect(describePlanForAi(plans)).toContain("but row 2: F{r}/E{r}*1");
    expect(hasFormulas(plans)).toBe(true);
  });

  it("同じ行の位置で読み合うシートは、データの行をそろえる（和集合）", () => {
    // 密度は 3・4 行目、音速は 3・4・9 行目（9 行目は名前なしの測定）。どちらも 3 行の表になる
    expect(d.excelRows).toEqual([3, 4, 9]);
    expect(s.excelRows).toEqual([3, 4, 9]);
    // 先頭の列は Excel の行番号（データがほかのシートにしか無い行も、表の行の数がそろう）
    expect(d.columns[0].name).toBe("Excel の行");
    expect(d.cells.map((r) => r[0])).toEqual(["3", "4", "9"]);
    expect(d.cells[2].slice(1).every((v) => v === "")).toBe(true);
    expect(s.cells[2]).toEqual(["9", "", "0.5", "", "0.7"]);
    expect(s.readsSheets).toEqual(["密度"]);
  });
});

describe("細工したシートでも大きくならない", () => {
  it("見出しだけが横に長く並ぶ疎なシートは、列とセルの上限で切る", () => {
    const header: Record<number, string> = {};
    for (let c = 1; c <= 5000; c++) header[c] = `h${c}`;
    const rows: Record<number, Record<number, string>> = { 1: header };
    for (let r = 2; r <= 2001; r++) rows[r] = { 1: `s${r}`, 2: "=A1|0" };
    const t0 = Date.now();
    const [p] = planWorkbook([sheet("big", rows)]);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(p.columns.length).toBeLessThanOrEqual(200);
    expect(p.columns.length * p.cells.length).toBeLessThanOrEqual(200_000);
    expect(p.truncated).toBe(true);
  });

  it("見えない文字を列名と値から除く", () => {
    const [p] = planWorkbook([sheet("s‮1", { 1: { 1: "名​前", 2: "値" }, 2: { 1: "A\u{E0041}", 2: "=1|1" } })]);
    expect(p.name).toBe("s 1");
    expect(p.columns[0].name).toBe("名 前");
    expect(p.cells[0][0]).toBe("A");
  });
});
