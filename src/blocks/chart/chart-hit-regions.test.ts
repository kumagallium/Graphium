import { describe, expect, it } from "vitest";
import { computeAxisRegions, nearestSeries, type AxisFace } from "./chart-hit-regions";
import { buildChart } from "./view";
import { DEFAULT_CHART_CONFIG, type ChartBlockConfig } from "./chart-config";

const face = (over: Partial<AxisFace> = {}): AxisFace => ({
  nameShown: true,
  name: "T",
  nameWidth: 12,
  labelsShown: true,
  range: true,
  nameMissing: false,
  ...over,
});
const off = face({ nameShown: false, labelsShown: false });
const base = { size: { width: 700, height: 460 }, gaps: { x: 34, y: 52, yRight: 52 }, sharedYName: null };
const grid = { left: 84, top: 48, width: 580, height: 340 };

describe("computeAxisRegions", () => {
  it("軸名と目盛りの場所が重ならず、枠の外側にある", () => {
    const r = computeAxisRegions({ ...base, panels: [{ index: 0, grid, x: face(), y: face(), yRight: off }] });
    expect(r.map((v) => `${v.part}-${v.axis}`).sort()).toEqual(["name-x", "name-y", "ticks-x", "ticks-y"]);
    const get = (part: string, axis: string) => r.find((v) => v.part === part && v.axis === axis)!.rect;
    expect(get("ticks", "x").top).toBeGreaterThanOrEqual(388);
    expect(get("ticks", "x").top + get("ticks", "x").height).toBeLessThanOrEqual(get("name", "x").top);
    expect(get("ticks", "y").left + get("ticks", "y").width).toBeLessThanOrEqual(84);
    expect(get("name", "y").left + get("name", "y").width).toBeLessThanOrEqual(get("ticks", "y").left + 3);
    expect(get("name", "y").left).toBeGreaterThanOrEqual(0);
  });

  it("名前の無いカテゴリの軸は目盛りから名前を書け、名前のあるものは目盛りを押せない", () => {
    const make = (nameMissing: boolean) =>
      computeAxisRegions({
        ...base,
        panels: [{ index: 0, grid, x: face({ range: false, nameMissing, nameShown: !nameMissing }), y: off, yRight: off }],
      }).map((v) => v.part);
    expect(make(true)).toEqual(["ticks"]);
    expect(make(false)).toEqual(["name"]);
  });

  it("ECharts が枠を縮めたら、縦の軸名と目盛りはその枠に、横の軸名は元の高さに合わせる", () => {
    const input = { ...base, panels: [{ index: 0, grid, x: face(), y: face(), yRight: off }] };
    const drawn = { ...grid, height: 190 };
    const rect = (part: string, axis: string, d?: typeof grid) =>
      computeAxisRegions(input, d ? [d] : []).find((v) => v.part === part && v.axis === axis)!.rect;
    const y = rect("name", "y", drawn);
    expect(y.top + y.height / 2).toBeCloseTo(48 + 95);
    expect(rect("name", "x", drawn)).toEqual(rect("name", "x"));
    expect(rect("ticks", "x", drawn).top).toBe(48 + 190 + 2);
  });

  it("まとめた縦軸名は、すべての枠を指す 1 つの場所になる", () => {
    const y = face({ nameShown: false });
    const r = computeAxisRegions({
      ...base,
      sharedYName: { name: "I", width: 10 },
      panels: [0, 1].map((index) => ({ index, grid: { ...grid, top: 20 + index * 200, height: 180 }, x: off, y, yRight: off })),
    });
    expect(r.filter((v) => v.part === "name").map((v) => v.panels)).toEqual([[0, 1]]);
  });
});

describe("nearestSeries", () => {
  const toPx = (_: number, [x, y]: [any, any]): [number, number] => [x, y];
  const line = { type: "line", data: [[0, 0], [100, 0]] };
  const dots = { type: "scatter", data: [[50, 8]] };
  it("線は点と点の間でも当たり、散布図は点の近くだけ当たる", () => {
    expect(nearestSeries([line], [3], toPx, { x: 50, y: 4 })).toBe(3);
    expect(nearestSeries([{ ...line, type: "scatter" }], [3], toPx, { x: 50, y: 4 })).toBeNull();
  });
  it("近い方を選び、遠いとき・飾りの系列・抜けた点は選ばない", () => {
    expect(nearestSeries([line, dots], [0, 1], toPx, { x: 50, y: 7 })).toBe(1);
    expect(nearestSeries([line, dots], [0, null], toPx, { x: 50, y: 7 })).toBe(0);
    expect(nearestSeries([line], [0], toPx, { x: 50, y: 30 })).toBeNull();
    expect(nearestSeries([{ type: "line", data: [[0, 0], [50, null], [100, 0]] }], [0], toPx, { x: 50, y: 0 })).toBeNull();
  });
});

describe("buildChart の押せる場所", () => {
  const result = {
    kind: "ok" as const,
    xAxis: "value" as const,
    categories: [],
    series: [
      { name: "a", points: [[1, 2], [2, 4], [3, 7]] },
      { name: "b", points: [[1, 3], [2, 5], [3, 6]] },
    ],
  } as any;
  const config = (over: Partial<ChartBlockConfig> = {}): ChartBlockConfig => ({
    ...DEFAULT_CHART_CONFIG,
    chartType: "scatter",
    series: [
      { sourceBlockId: "t", xColumn: "T", yColumn: "a", fit: "linear" },
      { sourceBlockId: "t", xColumn: "T", yColumn: "b" },
    ],
    marks: [{ kind: "y-line", value: "3" }],
    ...over,
  });
  it("描く系列の並びから設定の系列をたどれ、目印は系列として扱わない", () => {
    const fig = buildChart(result, config(), [], { width: 700 });
    expect(fig.seriesOwners).toHaveLength(fig.option.series.length);
    fig.option.series.forEach((s: any, i: number) => {
      const want = s.name === "a" || String(s.id).startsWith("fit") ? 0 : s.name === "b" ? 1 : null;
      expect([s.id ?? s.name, fig.seriesOwners[i]]).toEqual([s.id ?? s.name, want]);
    });
  });
  it("軸を隠したら場所も無くなる", () => {
    const hidden = { ...DEFAULT_CHART_CONFIG.xAxisDetail, show: false };
    const axes = (c: ChartBlockConfig) => computeAxisRegions(buildChart(result, c, [], { width: 700 }).axisRegionInput).map((r) => r.axis);
    expect(axes(config())).toContain("x");
    expect(axes(config({ xAxisDetail: hidden }))).not.toContain("x");
  });
});
