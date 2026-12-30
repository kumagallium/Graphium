// 帯の名前の置き場所のテスト（本物の ECharts の軸で確かめる）
import { describe, expect, it } from "vitest";
import * as echarts from "echarts";
import { seriesWithPlacedBandLabels } from "./band-label-place";
import type { AnnotationPanel, ChartAnnotation } from "./chart-annotations";

const GRID = { left: 50, top: 20, width: 500, height: 200 };
const PANEL: AnnotationPanel = {
  xAxisIndex: 0,
  yAxisIndex: 0,
  grid: GRID,
  categories: null,
  xLog: false,
  yLog: false,
  xTime: false,
};
const label = (text: string) => ({ show: true, formatter: () => text, fontSize: 14, position: "insideTop" });
const band = (from: number, to: number, text: string) => [{ xAxis: from, label: label(text) }, { xAxis: to }];
const text = (x: number, y: number, t = "(220)"): ChartAnnotation =>
  ({ id: "t", kind: "text", color: "black", size: "m", at: { x, y }, text: t }) as ChartAnnotation;

function place(areas: any[], annotations: ChartAnnotation[], lines: any[] = []) {
  const series = [
    { type: "line", data: [[0, 0], [100, 100]] },
    { id: "marks:0-left", type: "line", data: [], markLine: { data: lines }, markArea: { data: areas } },
  ];
  const chart = echarts.init(null, undefined, { renderer: "svg", ssr: true, width: 600, height: 260 }) as any;
  chart.setOption({ grid: GRID, xAxis: { min: 0, max: 100 }, yAxis: { min: 0, max: 100 }, series });
  try {
    return seriesWithPlacedBandLabels({
      chart,
      grids: [null],
      panels: [PANEL],
      annotations,
      series,
      markIdPrefix: "marks:",
      measure: (s, fs) => s.length * fs,
    });
  } finally {
    chart.dispose();
  }
}
const positions = (series: any[] | null) => series?.[1].markArea.data.map((a: any) => a[0].label.position);

describe("帯の名前の置き場所", () => {
  it("ぶつかる物が無ければ何も変えない", () => {
    expect(place([band(40, 60, "範囲")], [])).toBeNull();
    // 横に離れている・下に離れている
    expect(place([band(40, 60, "範囲")], [text(80, 98)])).toBeNull();
    expect(place([band(40, 60, "範囲")], [text(48, 50)])).toBeNull();
  });

  it("少しだけぶつかる名前は、上端のまま横へずらす", () => {
    // 名前は 300px を中心に幅 154px。左の文字の右端が、名前の左端に少しかかる
    const out = place([band(40, 60, "とても長い帯の名前です")], [text(23, 98)]);
    expect(positions(out)).toEqual(["insideTop"]);
    const [dx, dy] = out![1].markArea.data[0][0].label.offset;
    expect(dx).toBeGreaterThan(0);
    expect(dx).toBeLessThanOrEqual(11 * 14 * 0.3);
    expect(dy).toBe(0);
  });

  it("横へずらしても避けられない名前は、下端へ移す", () => {
    expect(positions(place([band(40, 60, "範囲")], [text(48, 98)]))).toEqual(["insideBottom"]);
  });

  it("縦線の名前とぶつかる名前は、下端へ移す", () => {
    const line = { xAxis: 45, label: { ...label("しきい値"), position: "insideEnd", align: "left" } };
    expect(positions(place([band(40, 60, "範囲")], [], [line]))).toEqual(["insideBottom"]);
  });

  it("帯の名前どうしがぶつかるときは、後のほうだけを移す", () => {
    expect(positions(place([band(40, 50, "長い名前の帯"), band(50, 60, "長い名前の帯")], []))).toEqual([
      "insideTop",
      "insideBottom",
    ]);
  });

  it("ほかの枠の注釈は数えない", () => {
    expect(place([band(40, 60, "範囲")], [{ ...text(48, 98), panelIndex: 1 }])).toBeNull();
  });
});
