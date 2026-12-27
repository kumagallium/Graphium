// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChartQuickEditor, axisPatch, type QuickTarget } from "./chart-quick-edit";
import { DEFAULT_CHART_CONFIG, panelAxis, type ChartBlockConfig } from "./chart-config";

afterEach(cleanup);

const config: ChartBlockConfig = {
  ...DEFAULT_CHART_CONFIG,
  chartType: "scatter",
  series: [
    { sourceBlockId: "t", xColumn: "T", yColumn: "sigma" },
    { sourceBlockId: "t", xColumn: "T", yColumn: "S" },
  ],
};
const split = (over: Partial<ChartBlockConfig> = {}): ChartBlockConfig => ({
  ...config,
  panels: { ...config.panels, rows: 2, cols: 1, joinVertical: false },
  ...over,
});

function open(target: QuickTarget, over: Partial<Parameters<typeof ChartQuickEditor>[0]> = {}) {
  const props = { onChange: vi.fn(), onClose: vi.fn(), onMore: vi.fn() };
  render(<ChartQuickEditor target={target} config={config} xAxisKind="value" hasRightAxis={false} {...props} {...over} />);
  return props;
}

describe("ChartQuickEditor", () => {
  it("軸名は図に出ている文字から直し始め、開いただけでは書かない", () => {
    const p = open({ kind: "axisName", axis: "y", panels: [0], shown: "sigma" });
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("sigma");
    expect(p.onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "σ (S/cm)" } });
    expect(p.onChange).toHaveBeenLastCalledWith({ yAxisName: "σ (S/cm)" });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("日本語の変換を確定する Enter と、変換を取り消す Esc では閉じない", () => {
    const p = open({ kind: "caption" });
    const input = screen.getByRole("textbox");
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    // WKWebView は変換の終わりの直後に、ふつうの Esc として届く
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: "Escape", keyCode: 27 });
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("範囲と対数を書く。ほかの軸の詳細は残す", () => {
    const p = open({ kind: "axisRange", axis: "y", panels: [0], range: true, withName: false });
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "900" } });
    expect(p.onChange).toHaveBeenLastCalledWith({ yMax: "900" });
    fireEvent.click(screen.getByRole("switch"));
    expect(p.onChange).toHaveBeenLastCalledWith({ yAxisDetail: { ...config.yAxisDetail, log: true } });
  });

  it("時間の軸に対数は出さない", () => {
    open({ kind: "axisRange", axis: "x", panels: [0], range: true, withName: false }, { xAxisKind: "time" });
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("系列は押したものだけを直し、当てはめ線は数値の軸のときだけ出す", () => {
    const p = open({ kind: "series", indices: [1] });
    fireEvent.click(screen.getByRole("switch"));
    const next = p.onChange.mock.lastCall![0].series;
    expect(next[0]).toEqual(config.series[0]);
    expect(next[1].fit).toBe("linear");
    cleanup();
    open({ kind: "series", indices: [1] }, { xAxisKind: "category" });
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("axisPatch", () => {
  const apply = (c: ChartBlockConfig, panels: number[], name: string) => ({
    ...c,
    ...axisPatch(c, panels, "y", { yAxisName: name }),
  });
  it("1 つ目の枠を直しても、2 つ目の枠の見た目は変わらない", () => {
    const next = apply(split({ yAxisName: "前" }), [0], "後");
    expect([panelAxis(next, 0).yAxisName, panelAxis(next, 1).yAxisName]).toEqual(["後", "前"]);
  });
  it("2 つ目の枠だけ・全部の枠を直せる", () => {
    expect([0, 1].map((p) => panelAxis(apply(split(), [1], "b"), p).yAxisName)).toEqual(["", "b"]);
    expect([0, 1].map((p) => panelAxis(apply(split(), [0, 1], "b"), p).yAxisName)).toEqual(["b", "b"]);
  });
  it("縦につないだ枠の横軸は、1 本として直る", () => {
    const c = split({ panels: { ...config.panels, rows: 2, cols: 1, joinVertical: true } });
    expect(axisPatch(c, [1], "x", { xAxisName: "T" })).toEqual({ xAxisName: "T" });
  });
});
