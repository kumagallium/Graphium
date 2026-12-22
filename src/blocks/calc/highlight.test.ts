import { describe, expect, it } from "vitest";
import { tokenizeCalcLine } from "./highlight";

/** 片を「文字:種類」の並びにして読みやすくする */
function read(text: string): string[] {
  return tokenizeCalcLine(text).map((t) => `${text.slice(t.from, t.to)}:${t.kind}`);
}

describe("tokenizeCalcLine", () => {
  it("決める変数の名前・数値を見分け、単位には色を付けない", () => {
    expect(read("n0 = 2 mmol")).toEqual(["n0:name", "2:number"]);
  });

  it("表・列の名前（文字列）と関数名を見分ける", () => {
    expect(read('mol = n0 * col("試薬表", "等量")')).toEqual([
      "mol:name",
      "col:function",
      '"試薬表":string',
      '"等量":string',
    ]);
  });

  it("名前の中の数字は数値にしない", () => {
    expect(read("x1 + y2")).toEqual([]);
  });

  it("小数・指数の数値をひとまとまりにする", () => {
    expect(read("k = 1.5e-3 * .5")).toEqual(["k:name", "1.5e-3:number", ".5:number"]);
  });

  it("== は代入ではないので、名前を太字にしない", () => {
    expect(read("a == 1")).toEqual(["1:number"]);
  });

  it("行の途中の = の左は名前にしない", () => {
    expect(read("2 * a = 3")).toEqual(["2:number", "3:number"]);
  });

  it("注釈より後ろは読まない。文字列の中の # は文字列のまま", () => {
    expect(read('a = 1 # 2 倍する')).toEqual(["a:name", "1:number"]);
    expect(read('col("試料 #1", "重さ")')).toEqual(["col:function", '"試料 #1":string', '"重さ":string']);
  });

  it("閉じていない文字列は行末まで", () => {
    expect(read('col("試薬')).toEqual(["col:function", '"試薬:string']);
  });

  it("列への書き込み（col(...) = 式）も同じ規則で読む", () => {
    expect(read('col("表 1", "合計") = a + 10')).toEqual([
      "col:function",
      '"表 1":string',
      '"合計":string',
      "10:number",
    ]);
  });

  it("日本語の変数名も名前として読む", () => {
    expect(read("密度 = 5.2")).toEqual(["密度:name", "5.2:number"]);
  });
});
