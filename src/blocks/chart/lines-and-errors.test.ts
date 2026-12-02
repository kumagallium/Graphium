// 線の描き方（行の順・階段・塗り）・誤差棒・縦横の目盛りを等しく、のデータ変換と option のテスト

import { describe, expect, it } from "vitest";
import { buildOption } from "./view";
import { DEFAULT_CHART_CONFIG, DEFAULT_PANELS_CONFIG, type ChartBlockConfig } from "./chart-config";
import { buildChartData, type ChartDataResult, type TableData } from "./chart-data";
import {
  CHART_MAX_DRAWN_POINTS,
  decimateSeriesPoints,
  decimateSeriesPointsWithIndex,
} from "./decimate";
import { ERROR_SERIES_ID_PREFIX } from "./error-bars";

type OkResult = Extract<ChartDataResult, { kind: "ok" }>;

const table = (rows: string[][]): TableData => ({ headers: ["x", "y", "e"], rows });

describe("buildChartData: つなぎ方（connect）", () => {
  const rows = [["3", "30", "1"], ["1", "10", "2"], ["2", "20", "3"]];
  const spec = { table: table(rows), xColumn: "x", yColumn: "y" };

  it("既定は X の昇順に並べ替える（従来どおり）", () => {
    const r = buildChartData({ chartType: "line", series: [spec] }) as OkResult;
    expect(r.series[0].points).toEqual([[1, 10], [2, 20], [3, 30]]);
    expect(r.series[0].errors).toBeUndefined();
  });

  it("connect: data は表の行の順のまま", () => {
    const r = buildChartData({ chartType: "line", series: [{ ...spec, connect: "data" }] }) as OkResult;
    expect(r.series[0].points).toEqual([[3, 30], [1, 10], [2, 20]]);
  });
});

describe("buildChartData: 誤差の列", () => {
  const rows = [["3", "30", "1"], ["1", "10", "2"], ["2", "20", "3"]];
  const spec = { table: table(rows), xColumn: "x", yColumn: "y", errorColumn: "e" };

  it("X で並べ替えても、誤差は点と同じ行のものが対応する", () => {
    const r = buildChartData({ chartType: "scatter", series: [spec] }) as OkResult;
    expect(r.series[0].points).toEqual([[1, 10], [2, 20], [3, 30]]);
    expect(r.series[0].errors).toEqual([2, 3, 1]);
  });

  it("行の順につなぐときも、誤差は行の順のまま", () => {
    const r = buildChartData({ chartType: "line", series: [{ ...spec, connect: "data" }] }) as OkResult;
    expect(r.series[0].errors).toEqual([1, 2, 3]);
  });

  it("数でない・負の誤差は null、列が無ければ誤差なし", () => {
    const r = buildChartData({
      chartType: "line",
      series: [
        { ...spec, table: table([["1", "1", "abc"], ["2", "2", "-1"], ["3", "3", ""], ["4", "4", "0.5"]]) },
        { ...spec, errorColumn: "none" },
      ],
    }) as OkResult;
    expect(r.series[0].errors).toEqual([null, null, null, 0.5]);
    expect(r.series[1].errors).toBeUndefined();
  });

  it("カテゴリ軸: 誤差はラベルに整列する", () => {
    const t: TableData = {
      headers: ["x", "y", "e"],
      rows: [["A", "1", "0.1"], ["B", "2", "bad"], ["C", "3", "0.3"]],
    };
    const r = buildChartData({
      chartType: "bar",
      series: [{ table: t, xColumn: "x", yColumn: "y", errorColumn: "e" }],
    }) as OkResult;
    expect(r.xAxis).toBe("category");
    expect(r.series[0].points).toEqual([1, 2, 3]);
    expect(r.series[0].errors).toEqual([0.1, null, 0.3]);
  });
});

describe("間引き: 行の順・誤差の対応", () => {
  // 往復する線（X が増えて戻る）。X の昇順ではない
  const loop = (n: number): Array<[number, number]> =>
    Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2 * 5;
      return [Math.cos(t) * 100, Math.sin(t) * 100 + i * 0.001] as [number, number];
    });

  it("range を渡さなければ、行の順のまま間引く（X では切らない）", () => {
    const pts = loop(CHART_MAX_DRAWN_POINTS * 5);
    const out = decimateSeriesPoints(pts, "line", null);
    expect(out.length).toBeLessThanOrEqual(CHART_MAX_DRAWN_POINTS);
    const index = new Map(pts.map((p, i) => [p, i]));
    const order = out.map((p) => index.get(p)!);
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1]);
  });

  it("残った点の元の添字を返す（誤差を同じ行で引ける）", () => {
    const pts = loop(CHART_MAX_DRAWN_POINTS * 5);
    const r = decimateSeriesPointsWithIndex(pts, "line", null);
    expect(r.points.length).toBe(r.indices.length);
    r.indices.forEach((src, k) => expect(r.points[k]).toEqual(pts[src]));
    const sc = decimateSeriesPointsWithIndex(pts, "scatter", null);
    sc.indices.forEach((src, k) => expect(sc.points[k]).toEqual(pts[src]));
  });

  it("上限以下は間引かず、添字は 0..n-1", () => {
    const pts: Array<[number, number]> = [[1, 1], [2, 2]];
    const r = decimateSeriesPointsWithIndex(pts, "line", null);
    expect(r.points).toBe(pts);
    expect(r.indices).toEqual([0, 1]);
  });
});

const cfg = (over: Partial<ChartBlockConfig> = {}): ChartBlockConfig => ({
  ...DEFAULT_CHART_CONFIG,
  series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }],
  ...over,
});

const valueResult = (over: Partial<OkResult["series"][number]> = {}): OkResult => ({
  kind: "ok",
  xAxis: "value",
  categories: [],
  series: [{ points: [[10, 1], [20, 5], [30, 2]], ...over }],
});

const errorSeriesOf = (option: any) =>
  (option.series as any[]).filter((s) => String(s.id).startsWith(ERROR_SERIES_ID_PREFIX));

describe("buildOption: 階段・塗り", () => {
  it("指定しなければ step も areaStyle も出ない", () => {
    const s = buildOption(valueResult(), cfg()).series[0];
    expect(s.step).toBeUndefined();
    expect(s.areaStyle).toBeUndefined();
  });

  it("step は end、area は薄い塗りになる", () => {
    const s = buildOption(
      valueResult(),
      cfg({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", step: true, area: true }] })
    ).series[0];
    expect(s.step).toBe("end");
    expect(s.areaStyle.opacity).toBeGreaterThan(0);
    expect(s.areaStyle.opacity).toBeLessThan(0.5);
  });

  it("折れ線でない系列には効かない", () => {
    const s = buildOption(
      valueResult(),
      cfg({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", type: "scatter", step: true, area: true }] })
    ).series[0];
    expect(s.step).toBeUndefined();
    expect(s.areaStyle).toBeUndefined();
  });

  it("オフセット表示中、area は無視される（step は効く）", () => {
    const s = buildOption(
      valueResult(),
      cfg({
        series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", step: true, area: true }],
        stack: { ...DEFAULT_CHART_CONFIG.stack, enabled: true },
      })
    ).series[0];
    expect(s.areaStyle).toBeUndefined();
    expect(s.step).toBe("end");
  });
});

describe("buildOption: 誤差棒", () => {
  const withErr = valueResult({ errors: [0.5, null, 1] });

  it("誤差の系列（custom）が足され、数でない行は描かれない", () => {
    const o = buildOption(withErr, cfg());
    expect(o.series).toHaveLength(2);
    const [err] = errorSeriesOf(o);
    expect(err.type).toBe("custom");
    expect(err.data).toEqual([
      [10, 1, 0.5, 1.5],
      [30, 2, 1, 3],
    ]);
  });

  it("誤差の列が無い系列には出ない", () => {
    expect(errorSeriesOf(buildOption(valueResult(), cfg()))).toHaveLength(0);
  });

  it("凡例に誤差の系列が出ない", () => {
    const o = buildOption(withErr, cfg());
    expect(o.legend.data.map((d: any) => (typeof d === "string" ? d : d.name))).toEqual(["y"]);
  });

  it("散布図・縦棒にも出る。積み上げた棒・ヒストグラムには出ない", () => {
    const scatter = buildOption(withErr, cfg({ chartType: "scatter" }));
    expect(errorSeriesOf(scatter)).toHaveLength(1);
    const bar = buildOption(withErr, cfg({ chartType: "bar" }));
    expect(errorSeriesOf(bar)).toHaveLength(1);
    const stacked = buildOption(
      withErr,
      cfg({ chartType: "bar", series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", stacked: true }] })
    );
    expect(errorSeriesOf(stacked)).toHaveLength(0);
    const hist = buildOption(withErr, cfg({ chartType: "histogram" }));
    expect(errorSeriesOf(hist)).toHaveLength(0);
  });

  it("カテゴリ軸の棒: x は添字、値の無い行は描かない", () => {
    const cat: OkResult = {
      kind: "ok",
      xAxis: "category",
      categories: ["A", "B", "C"],
      series: [{ points: [1, null, 3], errors: [0.1, 0.2, 0.3] }],
    };
    const [err] = errorSeriesOf(buildOption(cat, cfg({ chartType: "bar" })));
    expect(err.data).toEqual([
      [0, 1, 0.9, 1.1],
      [2, 3, 2.7, 3.3],
    ]);
  });

  it("色は系列の色。軸の割り当ても系列と同じ", () => {
    const o = buildOption(
      withErr,
      cfg({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", color: "#ff0000", axis: "right" }] })
    );
    const [err] = errorSeriesOf(o);
    expect(err.color).toBe("#ff0000");
    expect(err.yAxisIndex).toBe(o.series[0].yAxisIndex);
  });

  it("オフセット表示中は、規格化した倍率と同じ倍率で誤差も縮める", () => {
    const o = buildOption(
      valueResult({ errors: [0.5, 0.5, 0.5] }),
      cfg({ stack: { ...DEFAULT_CHART_CONFIG.stack, enabled: true } })
    );
    const [err] = errorSeriesOf(o);
    // 最大値 5 を 1 に揃える倍率 0.2。先頭の点は y = 0.2、誤差は 0.5 × 0.2 = 0.1
    expect(err.data[0][1]).toBeCloseTo(0.2, 10);
    expect(err.data[0][3] - err.data[0][1]).toBeCloseTo(0.1, 10);
    expect(err.data[0][1] - err.data[0][2]).toBeCloseTo(0.1, 10);
  });

  it("対数軸: 下端が 0 以下の点は下側のひげを描かない", () => {
    const o = buildOption(
      valueResult({ errors: [2, 0.1, 0.1] }),
      cfg({ yAxisDetail: { ...DEFAULT_CHART_CONFIG.yAxisDetail, log: true } })
    );
    const [err] = errorSeriesOf(o);
    expect(err.data[0]).toEqual([10, 1, null, 3]);
    expect(err.data[1][2]).toBeCloseTo(4.9, 10);
  });

  it("間引いても、点と同じ行の誤差を使う", () => {
    const n = CHART_MAX_DRAWN_POINTS * 4;
    // 行 i の誤差は (i % 7) + 1。y = i なので、描かれた点から行が分かる
    const big: OkResult = {
      kind: "ok",
      xAxis: "value",
      categories: [],
      series: [
        {
          points: Array.from({ length: n }, (_, i) => [i, i] as [number, number]),
          errors: Array.from({ length: n }, (_, i) => (i % 7) + 1),
        },
      ],
    };
    const o = buildOption(big, cfg());
    const [err] = errorSeriesOf(o);
    expect(o.series[0].data.length).toBeLessThanOrEqual(CHART_MAX_DRAWN_POINTS);
    expect(err.data.length).toBe(o.series[0].data.length);
    for (const [x, y, lo, hi] of err.data) {
      expect(hi - y).toBe((x % 7) + 1);
      expect(y - lo).toBe((x % 7) + 1);
    }
  });

  it("間引けない系列（カテゴリ軸）は、点が上限を超えたら誤差棒を描かず、ツールチップにも誤差を出さない", () => {
    const n = CHART_MAX_DRAWN_POINTS + 1;
    const big: OkResult = {
      kind: "ok",
      xAxis: "category",
      categories: Array.from({ length: n }, (_, i) => String(i)),
      series: [{ points: new Array(n).fill(1), errors: new Array(n).fill(0.1) }],
    };
    const o = buildOption(big, cfg({ chartType: "bar" }));
    expect(errorSeriesOf(o)).toHaveLength(0);
    expect(o.tooltip.formatter).toBeUndefined();
  });

  it("ツールチップの値に「± 誤差」が付く", () => {
    const o = buildOption(withErr, cfg());
    const html = o.tooltip.formatter([
      { seriesIndex: 0, seriesName: "y", axisValue: 10, value: [10, 1], dataIndex: 0, color: "#000" },
      { seriesIndex: 1, seriesName: "y", seriesId: `${ERROR_SERIES_ID_PREFIX}0`, value: [10, 1, 0.5, 1.5], dataIndex: 0 },
    ]);
    expect(html).toContain("y: 1 ± 0.5");
    // 誤差の系列は行にならない
    expect(html.match(/y: /g)).toHaveLength(1);
  });

  it("誤差が無い図のツールチップは従来のまま（formatter を足さない）", () => {
    expect(buildOption(valueResult(), cfg()).tooltip.formatter).toBeUndefined();
  });
});

describe("buildOption: 縦横の目盛りを等しく", () => {
  const size = { width: 720, height: 400 };
  const plotOf = (o: any) => ({
    width: 720 - o.grid.left - o.grid.right,
    height: 400 - o.grid.top - o.grid.bottom,
  });
  const axesOf = (o: any) => ({ x: [o.xAxis].flat()[0], y: [o.yAxis].flat()[0] });
  // X は 20 幅、Y は 4 幅（1px あたりの値は X の方が大きい → Y を広げる）
  const data = valueResult();

  it("指定しなければ min/max を足さない", () => {
    const { x, y } = axesOf(buildOption(data, cfg(), [], size));
    expect(x.min).toBeUndefined();
    expect(y.min).toBeUndefined();
  });

  it("範囲の狭い軸が広がり、1 単位あたりの長さが X・Y で等しくなる", () => {
    const o = buildOption(data, cfg({ equalAspect: true }), [], size);
    const { x, y } = axesOf(o);
    const plot = plotOf(o);
    expect(y.min).toBeLessThan(1);
    expect(y.max).toBeGreaterThan(5);
    expect((x.max - x.min) / plot.width).toBeCloseTo((y.max - y.min) / plot.height, 8);
  });

  it("明示した軸は動かさない（広げる側が明示されていれば何もしない）", () => {
    const wide = valueResult({ points: [[10, 1], [30, 4000]] });
    const { x, y } = axesOf(
      buildOption(wide, cfg({ equalAspect: true, xMin: "10", xMax: "30" }), [], size)
    );
    expect(x.min).toBe(10);
    expect(x.max).toBe(30);
    expect(y.min).toBeUndefined();
    expect(y.max).toBeUndefined();
  });

  it("両方明示なら何もしない", () => {
    const { x, y } = axesOf(
      buildOption(data, cfg({ equalAspect: true, xMin: "0", xMax: "40", yMin: "0", yMax: "6" }), [], size)
    );
    expect([x.min, x.max, y.min, y.max]).toEqual([0, 40, 0, 6]);
  });

  it("対数軸・時間軸・カテゴリ軸・オフセット表示では無視する", () => {
    const logY = axesOf(
      buildOption(
        data,
        cfg({ equalAspect: true, yAxisDetail: { ...DEFAULT_CHART_CONFIG.yAxisDetail, log: true } }),
        [],
        size
      )
    );
    expect(logY.y.min).toBeUndefined();
    const logX = axesOf(
      buildOption(
        data,
        cfg({ equalAspect: true, xAxisDetail: { ...DEFAULT_CHART_CONFIG.xAxisDetail, log: true } }),
        [],
        size
      )
    );
    expect(logX.y.min).toBeUndefined();
    const time = axesOf(buildOption({ ...data, xAxis: "time" }, cfg({ equalAspect: true }), [], size));
    expect(time.y.min).toBeUndefined();
    const cat = axesOf(
      buildOption(
        { kind: "ok", xAxis: "category", categories: ["A", "B"], series: [{ points: [1, 2] }] },
        cfg({ equalAspect: true }),
        [],
        size
      )
    );
    expect(cat.y.min).toBeUndefined();
    const stack = axesOf(
      buildOption(
        data,
        cfg({ equalAspect: true, stack: { ...DEFAULT_CHART_CONFIG.stack, enabled: true } }),
        [],
        size
      )
    );
    expect(stack.x.min).toBeUndefined();
  });

  it("枠を分けた図では、つないだ枠は対象外、つないでいない枠はそれぞれ揃える", () => {
    const two = (join: boolean) =>
      buildOption(
        { ...data, series: [data.series[0], data.series[0]] },
        cfg({
          equalAspect: true,
          panels: { ...DEFAULT_PANELS_CONFIG, rows: 2, joinVertical: join },
          series: [
            { sourceBlockId: "t1", xColumn: "x", yColumn: "y", panelIndex: 0 },
            { sourceBlockId: "t1", xColumn: "x", yColumn: "y", panelIndex: 1 },
          ],
        }),
        [],
        size
      );
    expect(two(true).yAxis.map((a: any) => a.min)).toEqual([undefined, undefined]);
    expect(two(false).yAxis.every((a: any) => typeof a.min === "number")).toBe(true);
  });
});
