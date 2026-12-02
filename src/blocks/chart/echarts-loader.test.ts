// echarts-loader.ts の登録漏れの回帰テスト。
// 他のテストはフルバンドルの echarts を使うので、ローダーが登録し忘れた
// チャートは通ってしまう。ローダーの core だけで SVG を描いて確かめる。

import { describe, expect, it } from "vitest";
import { loadECharts } from "./echarts-loader";
import { buildErrorBarData, errorBarSeries } from "./error-bars";

describe("loadECharts", () => {
  it("誤差棒の custom series が登録されていて、ひげが SVG に出る", async () => {
    const echarts = await loadECharts();
    const chart = echarts.init(null as never, null as never, {
      renderer: "svg",
      ssr: true,
      width: 400,
      height: 300,
    });
    const data = buildErrorBarData([[1, 5], [2, 6]], [1, 1]);
    const bars = errorBarSeries({ id: "errbar:0", color: "#ff0000", data });
    chart.setOption({
      animation: false,
      xAxis: { type: "value", min: 0, max: 3 },
      yAxis: { type: "value", min: 0, max: 10 },
      series: [bars],
    });
    const svg = chart.renderToSVGString();
    chart.dispose();
    // 1 つのひげは縦線 + 両端の横線 = 4 本の path（赤）
    const paths = svg.match(/<path[^>]*stroke="#ff0000"/g) ?? [];
    expect(paths.length).toBe(data.length * 4);
  });
});
