// 表参照の入力補完（computeCalcSuggestion / applyCalcSuggestion）
import { describe, expect, it } from "vitest";
import { applyCalcSuggestion, computeCalcSuggestion, insertCalcFunction } from "./suggest";
import type { TableColumnsIndex } from "../../features/table-meta/types";

const tables: TableColumnsIndex = {
  秤量表: { 質量: { values: [1] }, モル質量: { values: [2] } },
  "表 1": { 値: { values: [3] } },
};

/** caret 省略時は末尾 */
const at = (text: string) => computeCalcSuggestion(text, text.length, tables);

describe("computeCalcSuggestion", () => {
  it("table[ の直後で表名の候補が出る（引用符はまだ無くてよい）", () => {
    const s = at("sum(table[");
    expect(s?.kind).toBe("table");
    expect(s?.style).toBe("index");
    expect(s?.items.sort()).toEqual(["秤量表", "表 1"].sort());
  });

  it("入力途中の文字列で候補が絞られる", () => {
    const s = at('sum(table["秤');
    expect(s?.items).toEqual(["秤量表"]);
  });

  it("表名確定後の 2 つ目の [ で、その表の列名候補が出る", () => {
    const s = at('sum(table["秤量表"]["');
    expect(s?.kind).toBe("column");
    expect(s?.tableName).toBe("秤量表");
    expect(s?.items.sort()).toEqual(["モル質量", "質量"].sort());
  });

  it("col( でも同じ流れで補完できる", () => {
    expect(at("col(")?.kind).toBe("table");
    expect(at("col(")?.style).toBe("call");
    const s = at('col("秤量表", "');
    expect(s?.kind).toBe("column");
    expect(s?.style).toBe("call");
    expect(s?.tableName).toBe("秤量表");
  });

  it("補完文脈でないとき・候補ゼロのときは null", () => {
    expect(at("1 + 2")).toBeNull();
    expect(at('sum(table["無い表名')).toBeNull();
    expect(computeCalcSuggestion("table[", 0, tables)).toBeNull();
    expect(at("table[")).not.toBeNull();
    expect(computeCalcSuggestion("table[", 6, null)).toBeNull();
  });

  it("caret のある行だけで判定する（前の行の table[ に反応しない）", () => {
    expect(at("table[\n1 + 2")).toBeNull();
  });
});

describe("applyCalcSuggestion", () => {
  it("表名の確定は次の列名入力へ繋がる形まで入れる", () => {
    const text = "sum(table[秤";
    const s = computeCalcSuggestion(text, text.length, tables)!;
    const r = applyCalcSuggestion(text, text.length, s, "秤量表");
    expect(r.text).toBe('sum(table["秤量表"]["');
    expect(r.caret).toBe(r.text.length);
  });

  it("開き引用符まで打っていても二重にならない", () => {
    const text = 'sum(table["秤';
    const s = computeCalcSuggestion(text, text.length, tables)!;
    const r = applyCalcSuggestion(text, text.length, s, "秤量表");
    expect(r.text).toBe('sum(table["秤量表"]["');
  });

  it("列名の確定で参照が閉じる", () => {
    const text = 'sum(table["秤量表"]["質';
    const s = computeCalcSuggestion(text, text.length, tables)!;
    const r = applyCalcSuggestion(text, text.length, s, "質量");
    expect(r.text).toBe('sum(table["秤量表"]["質量"]');
  });

  it("col( スタイルは引数区切り・閉じ括弧で繋ぐ", () => {
    let text = "col(";
    let s = computeCalcSuggestion(text, text.length, tables)!;
    let r = applyCalcSuggestion(text, text.length, s, "秤量表");
    expect(r.text).toBe('col("秤量表", "');
    text = r.text;
    s = computeCalcSuggestion(text, text.length, tables)!;
    r = applyCalcSuggestion(text, text.length, s, "質量");
    expect(r.text).toBe('col("秤量表", "質量")');
  });

  it("caret より後ろのテキストは保たれる", () => {
    const text = "x = table[\ny = 1";
    const caret = "x = table[".length;
    const s = computeCalcSuggestion(text, caret, tables)!;
    const r = applyCalcSuggestion(text, caret, s, "表 1");
    expect(r.text).toBe('x = table["表 1"]["\ny = 1');
  });
});

describe("関数名の補完", () => {
  const at = (text: string) => computeCalcSuggestion(text, text.length, null);

  it("2 文字打つと前方一致する関数を出す（表が無くても）", () => {
    const s = at("total = su");
    expect(s?.kind).toBe("function");
    expect(s?.items).toEqual(["sum"]);
    expect(s?.replaceFrom).toBe("total = ".length);
  });

  it("1 文字では出さない", () => {
    expect(at("x = s")).toBeNull();
  });

  it("文字列の中・数値の後の単位・to の後・識別子の途中では出さない", () => {
    expect(at('col("su')).toBeNull();
    expect(at("t = 5 min")).toBeNull();
    expect(at("1 atm to me")).toBeNull();
    expect(at("x = a.su")).toBeNull();
  });

  it("確定すると name( まで入れて括弧の中に caret を置く", () => {
    const text = "m = me + 1";
    const caret = "m = me".length;
    const s = computeCalcSuggestion(text, caret, null)!;
    expect(s.items).toEqual(["mean", "median"]);
    const r = applyCalcSuggestion(text, caret, s, "median");
    expect(r.text).toBe("m = median( + 1");
    expect(r.caret).toBe("m = median(".length);
  });

  it("表の参照の途中なら、表名の候補を優先する", () => {
    const tables = { 秤量表: { 質量: { values: [1] } } };
    expect(computeCalcSuggestion('col("秤', 'col("秤'.length, tables)?.kind).toBe("table");
  });
});

describe("cell( の補完", () => {
  const rowNames = { 秤量表: ["BaCO3", "TiO2", "", "BaCO3", "Cu(NO3)2"] };
  const cellAt = (text: string) => computeCalcSuggestion(text, text.length, tables, rowNames);

  it("表名 → 行の名前 → 列名の順に候補が出る", () => {
    expect(cellAt("x = cell(")?.kind).toBe("table");
    const row = cellAt('x = cell("秤量表", "');
    expect(row?.kind).toBe("row");
    expect(row?.tableName).toBe("秤量表");
    // 空の名前は出さず、同じ名前は 1 つにまとめる
    expect(row?.items).toEqual(["BaCO3", "TiO2", "Cu(NO3)2"]);
    const col = cellAt('x = cell("秤量表", "Cu(NO3)2", "');
    expect(col?.kind).toBe("column");
    expect(col?.items.sort()).toEqual(["モル質量", "質量"].sort());
  });

  it("行の名前は入力途中の文字列で絞られる", () => {
    expect(cellAt('cell("秤量表", "Ti')?.items).toEqual(["TiO2"]);
  });

  it("確定すると次の引数へ繋がり、列名で閉じる", () => {
    let text = "x = cell(秤";
    let r = applyCalcSuggestion(text, text.length, cellAt(text)!, "秤量表");
    expect(r.text).toBe('x = cell("秤量表", "');
    text = r.text + "Ba";
    r = applyCalcSuggestion(text, text.length, cellAt(text)!, "BaCO3");
    expect(r.text).toBe('x = cell("秤量表", "BaCO3", "');
    r = applyCalcSuggestion(r.text, r.text.length, cellAt(r.text)!, "質量");
    expect(r.text).toBe('x = cell("秤量表", "BaCO3", "質量")');
  });

  it("ce と打つと関数名の候補に cell が出る", () => {
    expect(cellAt("x = ce")?.items).toEqual(["cell"]);
  });
});

describe("insertCalcFunction", () => {
  it("caret 位置に name( を入れる", () => {
    expect(insertCalcFunction("x = ", 4, "sum")).toEqual({ text: "x = sum(", caret: 8 });
  });

  it("直前が識別子の文字なら空白を挟む", () => {
    expect(insertCalcFunction("x = a", 5, "sum")).toEqual({ text: "x = a sum(", caret: 10 });
  });
});

describe("computeCalcSuggestion: 長い行", () => {
  it("手前 2,000 字を見て、置き換え位置は行全体の中の位置のまま", () => {
    const text = "a + ".repeat(1000) + 'table["';
    const s = computeCalcSuggestion(text, text.length, { t: {} } as TableColumnsIndex);
    expect(s).toMatchObject({ kind: "table", replaceFrom: text.length - 1, items: ["t"] });
  });

  it("開きが大量に並ぶ行でもすぐ終わる", () => {
    const text = "col(".repeat(40_000) + ",";
    const t = performance.now();
    expect(computeCalcSuggestion(text, text.length, { t: {} } as TableColumnsIndex)).toBeNull();
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
