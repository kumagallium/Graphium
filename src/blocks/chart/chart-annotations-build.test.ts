// buildChart が注釈を option にどう載せるか（枠ごとの custom series・枠の情報・編集中の除外）
import { describe, expect, it } from "vitest";
import { buildChart } from "./view";
import { ANNOTATION_SERIES_ID_PREFIX, parseChartAnnotations } from "./chart-annotations";
import { DEFAULT_CHART_CONFIG, DEFAULT_PANELS_CONFIG, type ChartBlockConfig } from "./chart-config";
import type { ChartDataResult } from "./chart-data";

type OkResult = Extract<ChartDataResult, { kind: "ok" }>;

const numeric: OkResult = {
  kind: "ok",
  xAxis: "value",
  categories: [],
  series: [{ points: [[10, 1], [20, 5], [30, 2]] }, { points: [[10, 3], [20, 1], [30, 4]] }],
};
const categorical: OkResult = {
  kind: "ok",
  xAxis: "category",
  categories: ["A", "B", "C"],
  series: [{ points: [1, 2, 3] }],
};

const annotations = parseChartAnnotations([
  { id: "p0", kind: "arrow", color: "blue", from: { x: 10, y: 1 }, to: { x: 20, y: 5 } },
  { id: "p1", kind: "text", color: "black", at: { x: 20, y: 3 }, text: "second", panelIndex: 1 },
]);

const cfg = (over: Partial<ChartBlockConfig> = {}): ChartBlockConfig => ({
  ...DEFAULT_CHART_CONFIG,
  series: [
    { sourceBlockId: "t1", xColumn: "x", yColumn: "a" },
    { sourceBlockId: "t1", xColumn: "x", yColumn: "b" },
  ],
  ...over,
});

const annSeries = (option: any) =>
  (option.series as any[]).filter((s) => typeof s.id === "string" && s.id.startsWith(ANNOTATION_SERIES_ID_PREFIX));

describe("buildChart と注釈", () => {
  it("注釈の無い図には系列を足さず、枠の情報だけを返す（option は注釈の分だけ増えない）", () => {
    const f = buildChart(numeric, cfg(), [], { width: 600 });
    expect(annSeries(f.option)).toEqual([]);
    expect(f.annotationPanels).toHaveLength(1);
    const g = f.annotationPanels[0].grid;
    expect(g.width).toBeGreaterThan(0);
    expect(g.height).toBeGreaterThan(0);
    expect(f.annotationPanels[0]).toMatchObject({ xAxisIndex: 0, yAxisIndex: 0, categories: null });
  });

  it("1 枠の図: 注釈の系列は 1 本。凡例の名前に入らず、tooltip を止め、軸の範囲に寄与しない値を持つ", () => {
    const base = buildChart(numeric, cfg(), [], { width: 600 });
    const f = buildChart(numeric, cfg({ annotations }), [], { width: 600 });
    const s = annSeries(f.option);
    expect(s).toHaveLength(1);
    // 枠 0 の注釈だけ（枠 1 のものは 1 枠の図には無い）
    expect(s[0].data).toEqual([[null]]);
    expect(s[0].tooltip.show).toBe(false);
    expect(s[0].silent).toBe(true);
    expect(s[0].type).toBe("custom");
    // 既存の系列・軸・凡例は変わらない
    expect(f.option.xAxis).toEqual(base.option.xAxis);
    expect(f.option.yAxis).toEqual(base.option.yAxis);
    expect(f.option.legend).toEqual(base.option.legend);
    expect((f.option.series as any[]).filter((x) => !annSeries({ series: [x] }).length)).toEqual(base.option.series);
  });

  it("2 枠の図: 枠ごとに 1 本・その枠の軸に割り当てる。枠の情報は枠の数だけ", () => {
    const f = buildChart(
      numeric,
      cfg({
        annotations,
        panels: { ...DEFAULT_PANELS_CONFIG, rows: 2 },
        series: [
          { sourceBlockId: "t1", xColumn: "x", yColumn: "a", panelIndex: 0 },
          { sourceBlockId: "t1", xColumn: "x", yColumn: "b", panelIndex: 1 },
        ],
      }),
      [],
      { width: 600 }
    );
    expect(f.annotationPanels).toHaveLength(2);
    const s = annSeries(f.option);
    expect(s.map((x) => x.id)).toEqual([`${ANNOTATION_SERIES_ID_PREFIX}0`, `${ANNOTATION_SERIES_ID_PREFIX}1`]);
    expect([s[0].xAxisIndex, s[1].xAxisIndex]).toEqual([0, 1]);
    // 枠の矩形は option の grid と同じ
    f.annotationPanels.forEach((p, i) => {
      const g = (f.option.grid as any[])[i];
      expect(p.grid).toEqual({ left: g.left, top: g.top, width: g.width, height: g.height });
    });
    // 2 枠目は 1 枠目より下にある
    expect(f.annotationPanels[1].grid.top).toBeGreaterThan(f.annotationPanels[0].grid.top);
  });

  it("右の Y 軸のある枠でも、注釈は左の軸（その枠の最初の Y 軸）で読む", () => {
    const f = buildChart(
      numeric,
      cfg({
        annotations,
        panels: { ...DEFAULT_PANELS_CONFIG, cols: 2 },
        series: [
          { sourceBlockId: "t1", xColumn: "x", yColumn: "a", panelIndex: 0, axis: "right" },
          { sourceBlockId: "t1", xColumn: "x", yColumn: "b", panelIndex: 1 },
        ],
      }),
      [],
      { width: 600 }
    );
    // 枠 0 は左右 2 本の Y 軸（番号 0・1）、枠 1 の左の軸は番号 2
    expect(f.annotationPanels.map((p) => p.yAxisIndex)).toEqual([0, 2]);
    const s = annSeries(f.option);
    expect(s.map((x) => x.yAxisIndex)).toEqual([0, 2]);
  });

  it("編集中の枠の注釈は図の側で描かない（重ね描きと二重にならない）。ほかの枠は描く", () => {
    const two = cfg({
      annotations,
      panels: { ...DEFAULT_PANELS_CONFIG, rows: 2 },
      series: [
        { sourceBlockId: "t1", xColumn: "x", yColumn: "a", panelIndex: 0 },
        { sourceBlockId: "t1", xColumn: "x", yColumn: "b", panelIndex: 1 },
      ],
    });
    const editing0 = buildChart(numeric, two, [], { width: 600, editingAnnotationPanel: 0 });
    expect(annSeries(editing0.option).map((x) => x.id)).toEqual([`${ANNOTATION_SERIES_ID_PREFIX}1`]);
    // 編集中も枠の情報は返す（空の枠から描き始められる）
    expect(editing0.annotationPanels).toHaveLength(2);
    const editingNone = buildChart(numeric, two, [], { width: 600, editingAnnotationPanel: null });
    expect(annSeries(editingNone.option)).toHaveLength(2);
  });

  it("項目の軸: 枠の情報に項目名の並びを持つ", () => {
    const f = buildChart(categorical, cfg({ chartType: "bar", series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "a" }] }), [], { width: 600 });
    expect(f.annotationPanels[0].categories).toEqual(["A", "B", "C"]);
  });

  it("対数軸の枠は、枠の情報に対数の印を持つ（0 以下の注釈を描かないため）", () => {
    const f = buildChart(
      numeric,
      cfg({ yAxisDetail: { ...DEFAULT_CHART_CONFIG.yAxisDetail, log: true } as any }),
      [],
      { width: 600 }
    );
    expect(f.annotationPanels[0].yLog).toBe(true);
    expect(f.annotationPanels[0].xLog).toBe(false);
  });
});
