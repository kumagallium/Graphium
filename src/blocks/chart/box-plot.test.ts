import { describe, expect, it } from "vitest";
import { buildChartData, computeBoxStats, type TableData } from "./chart-data";
import { boxSlotGeometry, boxTooltipFormatter, buildBoxData, BOX_ITEM, OUTLIER_ITEM } from "./box-plot";
import { buildChart } from "./view";
import { DEFAULT_CHART_CONFIG, parseChartBlockConfig, type ChartBlockConfig } from "./chart-config";

describe("箱の統計", () => {
  it("四分位は線形補間（Excel の QUARTILE.INC と同じ）", () => {
    const b = computeBoxStats([1, 2, 3, 4, 5, 6, 7, 8])!;
    expect(b.n).toBe(8);
    expect(b.q1).toBeCloseTo(2.75);
    expect(b.median).toBeCloseTo(4.5);
    expect(b.q3).toBeCloseTo(6.25);
    expect(b.low).toBe(1);
    expect(b.high).toBe(8);
    expect(b.outliers).toEqual([]);
  });

  it("1.5×IQR の外の値は外れ値にし、ひげはその内側の最も遠い値まで", () => {
    // Q1 = 2, Q3 = 4, IQR = 2 → 柵は -1 と 7
    const b = computeBoxStats([30, 1, 2, 3, 4, 5, 2, 3, 4, -10])!;
    expect(b.outliers).toEqual([-10, 30]);
    expect(b.low).toBe(1);
    expect(b.high).toBe(5);
  });

  it("値が 1 つなら箱は潰れた線、値が無ければ箱を作らない", () => {
    expect(computeBoxStats([3])).toMatchObject({ n: 1, low: 3, q1: 3, median: 3, q3: 3, high: 3, outliers: [] });
    expect(computeBoxStats([])).toBeNull();
  });
});

const table: TableData = {
  headers: ["condition", "yield", "purity"],
  rows: [
    ["A", "10", "90"],
    ["A", "12", "91"],
    ["B", "20", "80"],
    ["B", "", "82"],
    ["", "99", "70"],
    ["B", "22", "abc"],
  ],
};

describe("箱ひげ図のデータ", () => {
  it("グループの列が無い系列は、Y 列の値すべてで 1 つの箱（ラベルは系列の名前）", () => {
    const r = buildChartData({
      chartType: "box",
      series: [
        { table, xColumn: "condition", yColumn: "yield", label: "Yield" },
        { table, xColumn: "condition", yColumn: "purity" },
      ],
    });
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.xAxis).toBe("category");
    expect(r.categories).toEqual(["Yield", "purity"]);
    // 読めない値・空のセルは入れない
    expect(r.series[0].boxes?.[0]?.n).toBe(5);
    expect(r.series[0].boxes?.[1]).toBeNull();
    expect(r.series[1].boxes?.[1]?.n).toBe(5);
    // points は中央値（軸の共通処理が読む）
    expect(r.series[0].points).toEqual([20, null]);
  });

  it("グループの列を選ぶと、その値ごとに箱を分ける（グループが空の行は入れない）", () => {
    const r = buildChartData({
      chartType: "box",
      series: [{ table, xColumn: "", yColumn: "yield", groupColumn: "condition" }],
    });
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.categories).toEqual(["A", "B"]);
    expect(r.series[0].boxes?.map((b) => b?.n)).toEqual([2, 2]);
    expect(r.series[0].boxes?.[1]?.median).toBe(21);
  });

  it("グループの無い系列が同じ名前でも、箱を重ねない（2 本目から番号を足す）", () => {
    const r = buildChartData({
      chartType: "box",
      series: [
        { table, xColumn: "", yColumn: "yield" },
        { table, xColumn: "", yColumn: "yield" },
      ],
    });
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.categories).toEqual(["yield", "yield (2)"]);
  });

  it("値が 1 つも無ければ空", () => {
    expect(buildChartData({ chartType: "box", series: [{ table, xColumn: "", yColumn: "missing" }] }).kind).toBe("empty");
  });
});

describe("箱ひげ図の描画", () => {
  it("箱と外れ値を 1 つの系列のデータに並べる（値の無いカテゴリは描かない）", () => {
    const data = buildBoxData([null, computeBoxStats([30, 1, 2, 3, 4, 5, 2, 3, 4, -10])]);
    expect(data[0]).toEqual([BOX_ITEM, 1, 1, expect.any(Number), 3, expect.any(Number), 5, 10]);
    expect(data.slice(1)).toEqual([
      [OUTLIER_ITEM, 1, -10, -10, -10, -10, -10, 0],
      [OUTLIER_ITEM, 1, 30, 30, 30, 30, 30, 0],
    ]);
  });

  it("系列を横に並べるときは、帯の中で左から順に置く（1 つなら中央）", () => {
    expect(boxSlotGeometry(100, 0, 1).offset).toBeCloseTo(0);
    const left = boxSlotGeometry(100, 0, 2);
    const right = boxSlotGeometry(100, 1, 2);
    expect(left.offset).toBeCloseTo(-17.5);
    expect(right.offset).toBeCloseTo(17.5);
    // 箱は太くなりすぎない
    expect(boxSlotGeometry(1000, 0, 1).width).toBe(56);
  });

  const config = (over: Partial<ChartBlockConfig>): ChartBlockConfig => ({
    ...DEFAULT_CHART_CONFIG,
    chartType: "box",
    ...over,
  });

  it("グループの無い図は凡例を出さず、ツールチップは箱の統計", () => {
    const r = buildChartData({ chartType: "box", series: [{ table, xColumn: "", yColumn: "yield", label: "yield" }] });
    if (r.kind !== "ok") throw new Error(r.kind);
    const { option } = buildChart(r, config({ series: [{ sourceBlockId: "t", xColumn: "", yColumn: "yield" }] }), [], { width: 560 });
    expect(option.legend.show).toBe(false);
    expect(option.tooltip.trigger).toBe("item");
    const box = option.series[0];
    expect(box.type).toBe("custom");
    const html: string = option.tooltip.formatter({ seriesName: "yield", value: box.data[0] });
    expect(html).toContain("yield · yield");
    expect(html).toContain("n: 5");
    // 縦軸は 0 に縛らない
    expect(option.yAxis.scale ?? option.yAxis[0]?.scale).toBe(true);
  });

  it("グループのある図は凡例を出し、系列の箱を横に並べる", () => {
    const r = buildChartData({
      chartType: "box",
      series: [
        { table, xColumn: "", yColumn: "yield", groupColumn: "condition" },
        { table, xColumn: "", yColumn: "purity", groupColumn: "condition" },
      ],
    });
    if (r.kind !== "ok") throw new Error(r.kind);
    const { option } = buildChart(
      r,
      config({
        series: [
          { sourceBlockId: "t", xColumn: "", yColumn: "yield", groupColumn: "condition" },
          { sourceBlockId: "t", xColumn: "", yColumn: "purity", groupColumn: "condition" },
        ],
      }),
      [],
      { width: 560 }
    );
    expect(option.legend.show).toBe(true);
    expect(option.series).toHaveLength(2);
  });

  it("他の種類から切り替えて残った系列の棒・右軸では、縦軸を 0 に縛らず名前も消さない", () => {
    const r = buildChartData({ chartType: "box", series: [{ table, xColumn: "", yColumn: "yield", label: "yield" }] });
    if (r.kind !== "ok") throw new Error(r.kind);
    const { option } = buildChart(
      r,
      config({ series: [{ sourceBlockId: "t", xColumn: "", yColumn: "yield", type: "bar", stacked: true, axis: "right" }] }),
      [],
      { width: 560 }
    );
    const y = Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis;
    expect(y.scale).toBe(true);
    expect(y.name).toBe("yield");
  });

  it("ツールチップの名前と値はエスケープする", () => {
    const html = boxTooltipFormatter(["<b>"], { upper: "u", q3: "Q3", median: "m", q1: "Q1", lower: "l", outlier: "o" })({
      seriesName: "<img>",
      value: [OUTLIER_ITEM, 0, 1, 1, 1, 1, 1, 0],
    });
    expect(html).not.toContain("<img>");
    expect(html).not.toContain("<b>");
  });
});

describe("箱ひげ図の設定", () => {
  it("種類とグループの列を読み書きできる（空のグループは持たない）", () => {
    const c = parseChartBlockConfig(
      JSON.stringify({
        chartType: "box",
        series: [
          { sourceBlockId: "t", xColumn: "", yColumn: "yield", groupColumn: "condition" },
          { sourceBlockId: "t", xColumn: "", yColumn: "purity", groupColumn: "" },
        ],
      })
    );
    expect(c.chartType).toBe("box");
    expect(c.series[0].groupColumn).toBe("condition");
    expect(c.series[1].groupColumn).toBeUndefined();
  });
});
