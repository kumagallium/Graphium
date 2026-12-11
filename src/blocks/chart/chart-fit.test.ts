import { describe, expect, it } from "vitest";
import * as echarts from "echarts";
import { fitEquationText, fitLinear, FIT_SERIES_ID_PREFIX, MARK_SERIES_ID_PREFIX } from "./chart-fit";
import { buildChart } from "./view";
import {
  DEFAULT_AXIS_DETAIL,
  DEFAULT_CHART_CONFIG,
  DEFAULT_PANELS_CONFIG,
  parseChartBlockConfig,
  parseChartMarks,
  type ChartBlockConfig,
} from "./chart-config";

describe("直線の当てはめ", () => {
  it("最小二乗の傾き・切片・R² と、データの両端を返す", () => {
    const fit = fitLinear([[0, 1], [1, 3], [2, 5], [3, 7]])!;
    expect(fit.slope).toBeCloseTo(2);
    expect(fit.intercept).toBeCloseTo(1);
    expect(fit.r2).toBeCloseTo(1);
    expect(fit.n).toBe(4);
    expect(fit.from).toEqual([0, 1]);
    expect(fit.to[0]).toBe(3);
    expect(fit.to[1]).toBeCloseTo(7);
  });

  it("対数の軸は log10 を取って当て、両端は元の座標で返す（0 以下の点は除く）", () => {
    const pts: Array<[number, number]> = [[1, 10], [2, 100], [3, 1000], [4, 0]];
    const fit = fitLinear(pts, { logY: true })!;
    expect(fit.n).toBe(3);
    expect(fit.slope).toBeCloseTo(1);
    expect(fit.intercept).toBeCloseTo(0);
    expect(fit.to[1]).toBeCloseTo(1000);
  });

  it("2 点未満・X がすべて同じ・数でない点は当てない", () => {
    expect(fitLinear([[1, 2]])).toBeNull();
    expect(fitLinear([[1, 2], [1, 3]])).toBeNull();
    expect(fitLinear([[null, 2], ["a", 3], [Infinity, 1]] as any)).toBeNull();
  });

  it("式は有効数字 3 桁で、負の数・指数・対数の軸を書き分ける", () => {
    expect(fitEquationText({ slope: 2.3149, intercept: -0.40211, r2: 0.99812, n: 5, from: [0, 0], to: [1, 1] })).toBe(
      "y = 2.31x − 0.402 (R² = 0.998)"
    );
    expect(
      fitEquationText({ slope: -120340, intercept: 12.3, r2: 0.9912, n: 5, from: [0, 0], to: [1, 1] }, { logY: true })
    ).toBe("log₁₀y = −1.20×10⁵ x + 12.3 (R² = 0.991)");
    expect(fitEquationText({ slope: 1, intercept: 0, r2: 1, n: 2, from: [0, 0], to: [1, 1] })).toBe("y = 1x (R² = 1.000)");
  });
});

describe("目印の読み込み", () => {
  it("種類・値の無い要素、帯の終わりが無い要素を捨て、文字の制御文字を除く", () => {
    const marks = parseChartMarks([
      { kind: "y-line", value: " 5 ", label: "lim\u0007it" },
      { kind: "x-band", value: "1" },
      { kind: "circle", value: "1" },
      { kind: "y-line" },
      { kind: "x-band", value: "1", to: "2", axis: "right" },
      { kind: "y-band", value: "1", to: "2", axis: "right", panelIndex: 1.7 },
      "x",
      null,
    ]);
    expect(marks).toEqual([
      { kind: "y-line", value: "5", label: "limit" },
      { kind: "x-band", value: "1", to: "2" },
      { kind: "y-band", value: "1", to: "2", axis: "right", panelIndex: 1 },
    ]);
  });

  it("見た目の項目（色・太さ・線の種類）は許可リストのものだけ残す", () => {
    expect(
      parseChartMarks([
        { kind: "y-line", value: "1", color: "blue", weight: "bold", dash: "solid" },
        { kind: "y-line", value: "2", color: "pink", weight: "huge", dash: "dotted" },
        { kind: "y-line", value: "3", dash: "dashed", weight: "thin" },
      ])
    ).toEqual([
      { kind: "y-line", value: "1", color: "blue", weight: "bold", dash: "solid" },
      { kind: "y-line", value: "2" },
      { kind: "y-line", value: "3", weight: "thin", dash: "dashed" },
    ]);
  });

  it("上限の 20 個で切り、配列でなければ空", () => {
    expect(parseChartMarks(Array.from({ length: 30 }, () => ({ kind: "y-line", value: "1" })))).toHaveLength(20);
    expect(parseChartMarks({ kind: "y-line", value: "1" })).toEqual([]);
  });

  it("__proto__ などのキーは読まない", () => {
    const raw = JSON.parse('[{"kind":"y-line","value":"1","__proto__":{"polluted":true}}]');
    const [m] = parseChartMarks(raw);
    expect(Object.keys(m)).toEqual(["kind", "value"]);
    expect(({} as any).polluted).toBeUndefined();
  });

  it("目印・当てはめ線の無い旧ノートは、読み直しても JSON が変わらない", () => {
    const c = parseChartBlockConfig(JSON.stringify({ chartType: "line", series: [{ sourceBlockId: "t", xColumn: "a", yColumn: "b" }] }));
    expect("marks" in c).toBe(false);
    expect("fit" in c.series[0]).toBe(false);
    const withFit = parseChartBlockConfig(
      JSON.stringify({ series: [{ sourceBlockId: "t", xColumn: "a", yColumn: "b", fit: "linear" }], marks: [] })
    );
    expect(withFit.series[0].fit).toBe("linear");
    expect("marks" in withFit).toBe(false);
    expect(parseChartBlockConfig(JSON.stringify({ series: [{ sourceBlockId: "t", xColumn: "a", yColumn: "b", fit: "cubic" }] })).series[0].fit).toBeUndefined();
  });
});

type OkResult = Parameters<typeof buildChart>[0];
const points = (pts: Array<[number, number]>): OkResult => ({ kind: "ok", xAxis: "value", categories: [], series: [{ points: pts }] });
const config = (over: Partial<ChartBlockConfig>): ChartBlockConfig => ({
  ...DEFAULT_CHART_CONFIG,
  chartType: "scatter",
  series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y" }],
  ...over,
});

describe("当てはめ線と目印の描画", () => {
  const data = points([[0, 1], [1, 3], [2, 5], [3, 7]]);

  it("当てはめ線は破線の系列で、凡例にもツールチップにも出ない", () => {
    const { option } = buildChart(
      data,
      config({ series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y", fit: "linear" }] }),
      [],
      { width: 560 }
    );
    const fit = option.series.find((s: any) => String(s.id).startsWith(FIT_SERIES_ID_PREFIX));
    expect(fit.data).toEqual([[0, 1], [3, expect.closeTo(7)]]);
    expect(fit.lineStyle.type).toBe("dashed");
    expect(fit.markPoint.label.formatter()).toBe("y = 2x + 1 (R² = 1.000)");
    expect(option.legend.data.map((d: any) => d.name ?? d)).not.toContain(fit.name);
  });

  it("折れ線の軸のツールチップでも、当てはめ線・目印の行は出ない", () => {
    const { option } = buildChart(
      data,
      config({
        chartType: "line",
        series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y", fit: "linear" }],
        marks: [{ kind: "y-line", value: "6" }],
      }),
      [],
      { width: 560 }
    );
    expect(option.tooltip.trigger).toBe("axis");
    const params = option.series.map((s: any, seriesIndex: number) => ({
      seriesId: s.id,
      seriesName: s.name,
      seriesIndex,
      dataIndex: 0,
      value: [1, 3],
      color: "#000",
      axisValue: 1,
    }));
    const html: string = option.tooltip.formatter(params);
    expect(html.split("<br/>")).toHaveLength(2);
    expect(html).not.toContain(FIT_SERIES_ID_PREFIX);
    expect(html).not.toContain(MARK_SERIES_ID_PREFIX);
  });

  it("カテゴリの X 軸・オフセット表示では当てはめ線を描かない", () => {
    const cat: OkResult = { kind: "ok", xAxis: "category", categories: ["a", "b", "c"], series: [{ points: [1, 2, 3] as any }] };
    const { option } = buildChart(cat, config({ chartType: "line", series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y", fit: "linear" }] }), [], { width: 560 });
    expect(option.series.some((s: any) => String(s.id).startsWith(FIT_SERIES_ID_PREFIX))).toBe(false);
  });

  it("棒の系列に残った fit では当てはめ線を描かない", () => {
    const { option } = buildChart(
      data,
      config({ chartType: "scatter", series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y", type: "bar", fit: "linear" }] }),
      [],
      { width: 560 }
    );
    expect(option.series.some((s: any) => String(s.id).startsWith(FIT_SERIES_ID_PREFIX))).toBe(false);
  });

  it("ヒストグラムには目印を描かない（他の種類から切り替えて残った目印も）", () => {
    const { option } = buildChart(
      data,
      config({ chartType: "histogram", marks: [{ kind: "x-line", value: "1" }, { kind: "y-line", value: "2" }] }),
      [],
      { width: 560 }
    );
    expect(option.series.some((s: any) => String(s.id).startsWith(MARK_SERIES_ID_PREFIX))).toBe(false);
  });

  it("オフセット表示では横の目印を描かず、縦の目印は描く", () => {
    const { option } = buildChart(
      data,
      config({
        chartType: "line",
        stack: { ...DEFAULT_CHART_CONFIG.stack, enabled: true },
        marks: [{ kind: "y-line", value: "2" }, { kind: "x-line", value: "1" }],
      }),
      [],
      { width: 560 }
    );
    const hosts = option.series.filter((s: any) => String(s.id).startsWith(MARK_SERIES_ID_PREFIX));
    expect(hosts.flatMap((h: any) => h.markLine.data.map((d: any) => Object.keys(d)[0]))).toEqual(["xAxis"]);
  });

  it("目印は枠ごとの見えない系列に、線は markLine・帯は markArea で載る", () => {
    const { option } = buildChart(
      data,
      config({
        marks: [
          { kind: "y-line", value: "6", label: "limit" },
          { kind: "x-band", value: "1", to: "2" },
          { kind: "x-line", value: "abc" },
        ],
      }),
      [],
      { width: 560 }
    );
    const host = option.series.find((s: any) => String(s.id).startsWith(MARK_SERIES_ID_PREFIX));
    expect(host.markLine.data).toHaveLength(1);
    expect(host.markLine.data[0].yAxis).toBe(6);
    expect(host.markLine.data[0].label.formatter()).toBe("limit");
    expect(host.markArea.data).toEqual([[expect.objectContaining({ xAxis: 1 }), { xAxis: 2 }]]);
    expect(host.lineStyle.opacity).toBe(0);
  });

  it("見た目の無い目印は今までの灰色の破線のまま、あるものは線ごとに色・太さ・実線を持つ", () => {
    const { option } = buildChart(
      data,
      config({
        marks: [
          { kind: "y-line", value: "6" },
          { kind: "y-line", value: "7", color: "blue", weight: "bold", dash: "solid" },
          { kind: "x-band", value: "1", to: "2", color: "green" },
          { kind: "x-band", value: "3", to: "4" },
        ],
      }),
      [],
      { width: 560 }
    );
    const host = option.series.find((s: any) => String(s.id).startsWith(MARK_SERIES_ID_PREFIX));
    expect(host.markLine.lineStyle).toMatchObject({ type: "dashed", opacity: 0.7, width: 1 });
    expect(host.markLine.data[0].lineStyle).toBeUndefined();
    expect(host.markLine.data[1].lineStyle).toMatchObject({ color: "#0072B2", type: "solid", opacity: 1 });
    expect(host.markLine.data[1].lineStyle.width).toBeGreaterThan(1);
    expect(host.markArea.data[0][0].itemStyle).toEqual({ color: "#009E73", opacity: 0.2 });
    expect(host.markArea.data[1][0].itemStyle).toBeUndefined();
  });

  it("データの外の目印も見えるように、軸の範囲に含める（ECharts の実際の範囲で確かめる）", () => {
    const { option, height } = buildChart(data, config({ marks: [{ kind: "y-line", value: "20" }] }), [], { width: 560 });
    const chart = echarts.init(null, null, { renderer: "svg", ssr: true, width: 560, height }) as any;
    chart.setOption(option);
    const [, max] = chart.getModel().getComponent("yAxis", 0).axis.scale.getExtent();
    chart.dispose();
    expect(max).toBeGreaterThanOrEqual(20);
  });

  it("対数の軸で 0 以下の目印は描かない", () => {
    const { option } = buildChart(
      data,
      config({ yAxisDetail: { ...DEFAULT_AXIS_DETAIL, log: true }, marks: [{ kind: "y-line", value: "0" }] }),
      [],
      { width: 560 }
    );
    expect(option.series.some((s: any) => String(s.id).startsWith(MARK_SERIES_ID_PREFIX))).toBe(false);
  });

  it("枠を分けた図では、枠を指定した目印はその枠だけ、未指定はすべての枠に描く", () => {
    const two: OkResult = { kind: "ok", xAxis: "value", categories: [], series: [{ points: [[0, 1], [1, 2]] }, { points: [[0, 5], [1, 6]] }] };
    const { option } = buildChart(
      two,
      config({
        panels: { ...DEFAULT_PANELS_CONFIG, rows: 2, joinVertical: true },
        series: [
          { sourceBlockId: "t", xColumn: "x", yColumn: "a", panelIndex: 0 },
          { sourceBlockId: "t", xColumn: "x", yColumn: "b", panelIndex: 1 },
        ],
        marks: [{ kind: "x-line", value: "0.5" }, { kind: "y-line", value: "5.5", panelIndex: 1 }],
      }),
      [],
      { width: 560 }
    );
    const hosts = option.series.filter((s: any) => String(s.id).startsWith(MARK_SERIES_ID_PREFIX));
    expect(hosts.map((h: any) => h.xAxisIndex)).toEqual([0, 1]);
    expect(hosts[0].markLine.data.map((d: any) => Object.keys(d)[0])).toEqual(["xAxis"]);
    expect(hosts[1].markLine.data.map((d: any) => Object.keys(d)[0])).toEqual(["xAxis", "yAxis"]);
  });
});
