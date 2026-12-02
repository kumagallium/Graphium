// 縦横の目盛りを等しく: ECharts が実際に描く枠での 1 単位あたりの px を測る。
// （計算に渡す枠の寸法が、実際に描かれる枠とずれると、図は等しくならない）

import { describe, expect, it } from "vitest";
import { loadECharts } from "./echarts-loader";
import { buildChart } from "./view";
import { DEFAULT_CHART_CONFIG, type ChartBlockConfig } from "./chart-config";
import type { ChartDataResult } from "./chart-data";

type OkResult = Extract<ChartDataResult, { kind: "ok" }>;

// 行の順に往復する線（X は −5〜5、Y は −2〜2）
const loop: OkResult = {
  kind: "ok",
  xAxis: "value",
  categories: [],
  series: [
    {
      points: Array.from({ length: 25 }, (_, i) => {
        const t = (i / 24) * Math.PI * 2;
        return [Math.cos(t) * 5, Math.sin(t) * 2] as [number, number];
      }),
    },
  ],
};

const cfg = (over: Partial<ChartBlockConfig> = {}): ChartBlockConfig => ({
  ...DEFAULT_CHART_CONFIG,
  equalAspect: true,
  series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y", connect: "data" }],
  ...over,
});

async function pxPerUnit(config: ChartBlockConfig, width: number) {
  const figure = buildChart(loop, config, [], { width });
  const echarts = await loadECharts();
  const chart = echarts.init(null as never, null as never, {
    renderer: "svg",
    ssr: true,
    width,
    height: figure.height,
  });
  chart.setOption(figure.option);
  const at = (finder: object, v: number) => chart.convertToPixel(finder, v) as unknown as number;
  const out = {
    x: Math.abs(at({ xAxisIndex: 0 }, 1) - at({ xAxisIndex: 0 }, 0)),
    y: Math.abs(at({ yAxisIndex: 0 }, 1) - at({ yAxisIndex: 0 }, 0)),
    // buildChart が渡した余白どおりの枠が描かれたか
    rect: (chart as any).getModel().getComponent("grid").coordinateSystem.getRect(),
    grid: figure.option.grid,
    xAxis: figure.option.xAxis,
    yAxis: figure.option.yAxis,
  };
  chart.dispose();
  return out;
}

describe("縦横の目盛りを等しく（実際の描画での 1 単位あたりの長さ）", () => {
  for (const width of [680, 500, 720]) {
    it(`幅 ${width}: X と Y の 1 単位の長さが 2% 以内で等しい`, async () => {
      const r = await pxPerUnit(cfg(), width);
      expect(Math.abs(r.x - r.y) / r.x).toBeLessThan(0.02);
      // 端の目盛りラベルが丸めていない値で枠を押し縮めない（枠は指定どおり）
      expect(r.rect.x).toBeCloseTo(r.grid.left, 5);
      expect(r.rect.width).toBeCloseTo(width - r.grid.left - r.grid.right, 5);
    });
  }

  it("範囲を広げた軸は、両端の目盛りラベルを出さない", async () => {
    const r = await pxPerUnit(cfg(), 680);
    for (const axis of [r.xAxis, r.yAxis]) {
      expect(axis.axisLabel.showMinLabel).toBe(false);
      expect(axis.axisLabel.showMaxLabel).toBe(false);
    }
  });

  it("片側だけ明示した軸があっても等しい", async () => {
    for (const over of [{ xMin: "-6" }, { xMax: "6" }, { yMin: "-30" }, { yMax: "30" }]) {
      const r = await pxPerUnit(cfg(over), 680);
      expect(Math.abs(r.x - r.y) / r.x).toBeLessThan(0.02);
    }
  });

  it("縦長の枠で X の範囲が広がるときも等しい", async () => {
    const tall: OkResult = { ...loop, series: [{ points: (loop.series[0].points as Array<[number, number]>).map(([x, y]) => [x / 5, y * 5] as [number, number]) }] };
    const figure = buildChart(tall, cfg(), [], { width: 680 });
    const echarts = await loadECharts();
    const chart = echarts.init(null as never, null as never, { renderer: "svg", ssr: true, width: 680, height: figure.height });
    chart.setOption(figure.option);
    const at = (finder: object, v: number) => chart.convertToPixel(finder, v) as unknown as number;
    const x = Math.abs(at({ xAxisIndex: 0 }, 1) - at({ xAxisIndex: 0 }, 0));
    const y = Math.abs(at({ yAxisIndex: 0 }, 1) - at({ yAxisIndex: 0 }, 0));
    chart.dispose();
    expect(Math.abs(x - y) / x).toBeLessThan(0.02);
  });
});
