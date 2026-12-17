import { describe, expect, it } from "vitest";
import { calcChartTable } from "./chart-table";
import { buildCalcView } from "./table-view";
import { suggestSeries } from "../chart/chart-config";
import { withCalcHeaders, withCalcNames } from "../chart/calc-source";
import { DEFAULT_CHART_CONFIG } from "../chart/chart-config";

const tables = { ZEM: { "T (K)": { values: [300, 400] }, S: { values: [1, null] } } };
const tableOf = async (source: string, rowNames?: Record<string, string[]>, t = tables) =>
  calcChartTable(await buildCalcView(source, t, rowNames), t, rowNames)!;

describe("calcChartTable", () => {
  it("列は変数名で指し、見出しは注釈と単位。はじめに描くのは結果だけ", async () => {
    const t = await tableOf('T = col("ZEM","T (K)") * 1 K  # 温度\nmid = T * 2\ny = mid * col("ZEM","S")  # 答え');
    expect(t.names).toEqual(["T", "S", "mid", "y"]);
    expect(t.headers).toEqual(["温度 (K)", "S", "mid (K)", "答え (K)"]);
    expect(t.rows).toEqual([["300", "1", "600", "600"], ["400", "", "800", ""]]);
    expect(suggestSeries(t, "c")).toEqual([{ sourceBlockId: "c", xColumn: "温度 (K)", yColumn: "答え (K)" }]);
  });

  it("測った点の違うまとまりでも、x と y は同じまとまりから選ぶ", async () => {
    const two = { A: { t: { values: [1, 2, 3] } }, B: { u: { values: [10, 20] } } };
    const t = await tableOf('t = col("A","t")\np = t * 2\nu = col("B","u")\nq = u * 2', undefined, two as any);
    expect(t.suggested).toEqual({ x: "u", y: ["q"] });
    expect(t.rows[2]).toEqual(["3", "6", "", ""]);
  });

  it("画面には 200 行までしか出さなくても、チャートには全部の行を渡す", async () => {
    const long = { A: { t: { values: Array.from({ length: 500 }, (_, i) => i) } } };
    const t = await tableOf('y = col("A","t") * 2', undefined, long as any);
    expect(t.rows).toHaveLength(500);
    expect(t.rows[499]).toEqual(["499", "998"]);
  });

  it("同じ名前へ代入し直したら最後の値だけ。同じ見出しは番号で分ける", async () => {
    const t = await tableOf('a = col("ZEM","T (K)")  # 値\na = a * 2  # 値\nb = a * 3  # 値');
    expect(t.names).toEqual(["a", "b"]);
    expect(t.headers).toEqual(["値", "値 2"]);
    expect(t.rows[0]).toEqual(["600", "1800"]);
  });

  it("行の名前があれば、それを x にする", async () => {
    const named = { W: { 試料: { values: [null, null] }, m: { values: [1, 2] } } };
    const t = await tableOf('w = col("W","m") * 2', { W: ["A", "B"] }, named as any);
    expect(t.suggested.x).toBe("試料");
    expect(t.rows.map((r) => r[0])).toEqual(["A", "B"]);
  });

  it("表にできる列が無ければ null", async () => {
    expect(await tableOf("a = 1")).toBeNull();
  });
});

describe("チャートの設定との行き来", () => {
  const source = (t: Awaited<ReturnType<typeof tableOf>>) => ({ c: { signature: "", name: "", hasColumns: true, read: () => t } });

  it("変数名で保存するので、注釈と単位を書き換えても同じ列を指す", async () => {
    const before = source(await tableOf('T = col("ZEM","T (K)") * 1 K  # 温度\ny = T * 2  # 答え'));
    const after = source(await tableOf('T = col("ZEM","T (K)") * 1 K  # 測定温度\ny = T * 2 / (1 s)  # 別の名前'));
    const shown = { ...DEFAULT_CHART_CONFIG, series: [{ sourceBlockId: "c", xColumn: "温度 (K)", yColumn: "答え (K)" }] };
    const stored = withCalcNames(shown, before);
    expect(stored.series[0]).toEqual({ sourceBlockId: "c", xColumn: "T", yColumn: "y" });
    expect(withCalcHeaders(stored, before)).toEqual(shown);
    expect(withCalcHeaders(stored, after).series[0]).toEqual({ sourceBlockId: "c", xColumn: "測定温度 (K)", yColumn: "別の名前 (K/s)" });
  });

  it("計算でない参照先と、まだ読めない計算には触らない", () => {
    const config = { ...DEFAULT_CHART_CONFIG, series: [{ sourceBlockId: "table", xColumn: "T", yColumn: "y" }] };
    expect(withCalcHeaders(config, { c: { signature: "", name: "", hasColumns: false, read: () => null } })).toBe(config);
    expect(withCalcNames(config, undefined)).toBe(config);
  });
});
