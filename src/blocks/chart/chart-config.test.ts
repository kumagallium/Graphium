import { withUniqueHeaders } from "./chart-data";
// chart-config.ts（設定 JSON のパース・デフォルト埋め・旧形式マイグレーション）のテスト

import { describe, it, expect } from "vitest";
import {
  legendPositionInsidePanel,
  panelLegendPosition,
  withPanelLegendPosition,
  DEFAULT_CHART_CONFIG,
  CHART_WIDTH_RATIO_MIN,
  parseChartBlockConfig,
  resolveSeriesStyle,
  serializeChartBlockConfig,
  seriesConfigDisplayName,
  suggestSeries,
  retargetSeriesGroup,
  dedupeSeries,
  seriesForNewSource,
  NEW_SOURCE_MAX_SERIES,
  usesRightAxis,
  isStackActive,
  stackSeriesDisplayName,
  DEFAULT_STACK_CONFIG,
  STACK_GAP_RANGE,
  DEFAULT_PANELS_CONFIG,
  PANEL_SPLIT_RANGE,
  panelCount,
  seriesPanelIndex,
  stackConfigForPanel,
  withStackConfigForPanel,
  axisOwnerPanel,
  panelAxis,
  withPanelAxis,
  assetSourceKey,
  isAssetSourceKey,
  assetFileIdFromKey,
  assetSourceLabel,
  pruneAssetSources,
  collectChartAssetFileIds,
  type ChartSeriesConfig,
} from "./chart-config";
import type { TableData } from "./chart-data";

describe("parseChartBlockConfig", () => {
  it("空文字・壊れた JSON はデフォルトに落ちる", () => {
    expect(parseChartBlockConfig("")).toEqual(DEFAULT_CHART_CONFIG);
    expect(parseChartBlockConfig("{broken")).toEqual(DEFAULT_CHART_CONFIG);
    expect(parseChartBlockConfig("null")).toEqual(DEFAULT_CHART_CONFIG);
  });

  it("図の幅の割合: 旧ノート・壊れた値は 1、範囲外は 0.3〜1 に収める", () => {
    expect(parseChartBlockConfig(JSON.stringify({ chartType: "line" })).widthRatio).toBe(1);
    expect(parseChartBlockConfig(JSON.stringify({ widthRatio: "0.5" })).widthRatio).toBe(1);
    expect(parseChartBlockConfig(JSON.stringify({ widthRatio: 0.5 })).widthRatio).toBe(0.5);
    expect(parseChartBlockConfig(JSON.stringify({ widthRatio: 0.05 })).widthRatio).toBe(CHART_WIDTH_RATIO_MIN);
    expect(parseChartBlockConfig(JSON.stringify({ widthRatio: 3 })).widthRatio).toBe(1);
  });

  it("欠けたフィールドはデフォルトで埋まる（後方互換）", () => {
    const parsed = parseChartBlockConfig(JSON.stringify({ chartType: "bar" }));
    expect(parsed.chartType).toBe("bar");
    expect(parsed.series).toEqual([]);
    expect(parsed.aspect).toBe("standard");
    expect(parsed.showLegend).toBe(true);
    expect(parsed.showFrame).toBe(true);
    expect(parsed.xAxisDetail.showGrid).toBe(false);
    expect(parsed.yAxisDetail.showGrid).toBe(false);
    expect(parsed.xAxisDetail.tickInside).toBe(true);
  });

  it("旧グリッドフラグ（showGrid / showGridX / showGridY）は軸詳細に引き継がれる", () => {
    const both = parseChartBlockConfig(JSON.stringify({ showGrid: true }));
    expect(both.xAxisDetail.showGrid).toBe(true);
    expect(both.yAxisDetail.showGrid).toBe(true);
    const onlyY = parseChartBlockConfig(JSON.stringify({ showGridY: true }));
    expect(onlyY.xAxisDetail.showGrid).toBe(false);
    expect(onlyY.yAxisDetail.showGrid).toBe(true);
  });

  it("軸詳細は部分マージで読める（欠けはデフォルト）", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({ xAxisDetail: { showLabels: false, labelRotate: 45, tickInside: false } })
    );
    expect(parsed.xAxisDetail).toEqual({
      show: true,
      showLine: true,
      showTicks: true,
      showLabels: false,
      labelRotate: 45,
      tickInside: false,
      showGrid: false,
    });
  });

  it("旧形式（1 テーブル + yColumns + seriesOptions）は系列モデルに移行される", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        chartType: "line",
        xColumn: "日時",
        yColumns: ["痛み", "気圧"],
        seriesOptions: { 気圧: { axis: "right", color: "#2563EB" }, 痛み: { label: "頭痛" } },
      }),
      "table-1"
    );
    expect(parsed.series).toEqual([
      { sourceBlockId: "table-1", xColumn: "日時", yColumn: "痛み", label: "頭痛" },
      { sourceBlockId: "table-1", xColumn: "日時", yColumn: "気圧", axis: "right", color: "#2563EB" },
    ]);
  });

  it("系列の色は、色の書き方だけを読む（外の画像を読む値・宣言を足す値は既定色に戻る）", () => {
    const bad = ["url(https://attacker.example/x.png)", "red;background:url(https://attacker.example/x)", "var(--x)", 'red"><img src=x>', 12, null, { toString: 1 }];
    const good = ["#2563EB", "rgb(220, 38, 38)", "hsl(210 50% 40% / 0.5)", "red"];
    for (const color of [...bad, ...good]) {
      const kept = good.includes(color as string) ? { color } : {};
      const now = parseChartBlockConfig(
        JSON.stringify({ chartType: "line", series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", color }] }),
        "",
      );
      expect(now.series, JSON.stringify(color)).toEqual([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", ...kept }]);
      const old = parseChartBlockConfig(
        JSON.stringify({ chartType: "line", xColumn: "x", yColumns: ["y"], seriesOptions: { y: { color } } }),
        "t1",
      );
      expect(old.series, JSON.stringify(color)).toEqual([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", ...kept }]);
    }
  });

  it("旧形式の histogram は対象列が yColumn に移る", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({ chartType: "histogram", xColumn: "痛み" }),
      "table-1"
    );
    expect(parsed.series).toEqual([
      { sourceBlockId: "table-1", xColumn: "", yColumn: "痛み" },
    ]);
  });

  it("series の不正エントリは落とす", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        series: [
          { sourceBlockId: "t1", xColumn: "日時", yColumn: "痛み", type: "bar" },
          { sourceBlockId: "t1" }, // yColumn 欠け
          "junk",
          { sourceBlockId: "t1", xColumn: "日時", yColumn: "気圧", type: "pie" }, // 不正 type
        ],
      })
    );
    expect(parsed.series).toEqual([
      { sourceBlockId: "t1", xColumn: "日時", yColumn: "痛み", type: "bar" },
      { sourceBlockId: "t1", xColumn: "日時", yColumn: "気圧" },
    ]);
  });

  it("系列スタイルの不正値は落として既定に戻す", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        series: [
          {
            sourceBlockId: "t1",
            xColumn: "日時",
            yColumn: "痛み",
            lineType: "dotted",
            lineWidth: "thin",
            showSymbol: false,
            symbol: "emptyRect",
            symbolSize: "small",
            barWidth: "wide",
            stacked: true,
          },
          {
            sourceBlockId: "t1",
            xColumn: "日時",
            yColumn: "気圧",
            lineType: "wavy",
            lineWidth: "hairline",
            showSymbol: "yes",
            symbol: "star",
            symbolSize: "huge",
            barWidth: "fat",
            stacked: 1,
          },
        ],
      })
    );
    expect(parsed.series[0]).toEqual({
      sourceBlockId: "t1",
      xColumn: "日時",
      yColumn: "痛み",
      lineType: "dotted",
      lineWidth: "thin",
      showSymbol: false,
      symbol: "emptyRect",
      symbolSize: "small",
      barWidth: "wide",
      stacked: true,
    });
    expect(parsed.series[1]).toEqual({ sourceBlockId: "t1", xColumn: "日時", yColumn: "気圧" });
  });

  it("serialize → parse で往復できる", () => {
    const config = {
      ...DEFAULT_CHART_CONFIG,
      chartType: "scatter" as const,
      series: [
        { sourceBlockId: "t1", xColumn: "気圧", yColumn: "痛み", label: "頭痛", color: "#DC2626" },
        { sourceBlockId: "t2", xColumn: "日時", yColumn: "睡眠", axis: "right" as const, type: "line" as const },
      ],
      caption: "気圧と頭痛強度",
      xAxisKind: "value" as const,
      xMin: "990",
      xMax: "1020",
      yMin: "0",
      yMax: "10",
      aspect: "spectrum" as const,
      xAxisDetail: {
        ...DEFAULT_CHART_CONFIG.xAxisDetail,
        showGrid: true,
        labelRotate: 45,
        tickInside: false,
      },
      yAxisDetail: { ...DEFAULT_CHART_CONFIG.yAxisDetail, showLabels: false },
      legendPosition: "inside-top-right" as const,
      legendOrient: "vertical" as const,
      yRightAxisName: "睡眠時間",
    };
    expect(parseChartBlockConfig(serializeChartBlockConfig(config))).toEqual(config);
  });

  it("凡例の範囲: 旧ノートは図全体、panel は往復で保たれ、未知の値は図全体に落ちる", () => {
    expect(parseChartBlockConfig("{}").legendScope).toBe("figure");
    expect(parseChartBlockConfig(JSON.stringify({ legendScope: "panel" })).legendScope).toBe("panel");
    expect(parseChartBlockConfig(JSON.stringify({ legendScope: "nope" })).legendScope).toBe("figure");
    const config = { ...DEFAULT_CHART_CONFIG, legendScope: "panel" as const };
    expect(parseChartBlockConfig(serializeChartBlockConfig(config)).legendScope).toBe("panel");
  });

  it("枠ごとの凡例位置の上書き: 不正値は null、末尾の null は落ち、実効位置は枠の中", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({ panelLegendPositions: ["inside-top-left", "nope", null] })
    );
    expect(parsed.panelLegendPositions).toEqual(["inside-top-left", null, null]);
    const withOverride = withPanelLegendPosition(DEFAULT_CHART_CONFIG, 2, "inside-bottom-right");
    expect(withOverride.panelLegendPositions).toEqual([null, null, "inside-bottom-right"]);
    expect(withPanelLegendPosition(withOverride, 2, null).panelLegendPositions).toEqual([]);
    // 上書きが無い枠は図の位置（枠の中に読み替え）に従う
    expect(panelLegendPosition({ ...withOverride, legendPosition: "top-right" }, 0)).toBe("inside-top-right");
    expect(panelLegendPosition(withOverride, 2)).toBe("inside-bottom-right");
  });

  it("枠ごとの凡例の位置は枠の中に読み替える（保存値は変えない）", () => {
    expect(legendPositionInsidePanel("top-left")).toBe("inside-top-left");
    expect(legendPositionInsidePanel("top-right")).toBe("inside-top-right");
    expect(legendPositionInsidePanel("bottom")).toBe("inside-bottom-left");
    expect(legendPositionInsidePanel("inside-bottom-right")).toBe("inside-bottom-right");
  });
});

describe("suggestSeries / helpers", () => {
  const diary: TableData = {
    headers: ["日時", "痛み", "気圧", "メモ"],
    rows: [
      ["2026-08-09 07:30", "6", "1008", "寝不足"],
      ["2026-08-10 21:00", "3", "1013", ""],
    ],
  };

  it("X = 最初の列、系列 = それ以外の数値列", () => {
    expect(suggestSeries(diary, "t1")).toEqual([
      { sourceBlockId: "t1", xColumn: "日時", yColumn: "痛み" },
      { sourceBlockId: "t1", xColumn: "日時", yColumn: "気圧" },
    ]);
  });

  it("スタイル未設定は従来の描画と同じ値に解決される", () => {
    const series: ChartSeriesConfig = { sourceBlockId: "t1", xColumn: "日時", yColumn: "痛み" };
    expect(resolveSeriesStyle(series, "line")).toEqual({
      lineType: "solid",
      lineWidth: "medium",
      showSymbol: true,
      // ECharts の既定に合わせる（折れ線は白抜き円・散布図は塗り円）
      symbol: "emptyCircle",
      symbolSize: "medium",
      barWidth: "auto",
      stacked: false,
    });
    expect(resolveSeriesStyle(series, "scatter").symbol).toBe("circle");
    expect(resolveSeriesStyle(undefined, "bar").barWidth).toBe("auto");
  });

  it("設定したスタイルは種類の既定より優先される", () => {
    const series: ChartSeriesConfig = {
      sourceBlockId: "t1",
      xColumn: "日時",
      yColumn: "痛み",
      lineType: "dashed",
      lineWidth: "thick",
      showSymbol: false,
      symbol: "triangle",
      symbolSize: "large",
      barWidth: "narrow",
      stacked: true,
    };
    expect(resolveSeriesStyle(series, "line")).toEqual({
      lineType: "dashed",
      lineWidth: "thick",
      showSymbol: false,
      symbol: "triangle",
      symbolSize: "large",
      barWidth: "narrow",
      stacked: true,
    });
  });

  it("seriesConfigDisplayName / usesRightAxis", () => {
    const config = {
      ...DEFAULT_CHART_CONFIG,
      series: [
        { sourceBlockId: "t1", xColumn: "日時", yColumn: "痛み", label: "頭痛" },
        { sourceBlockId: "t1", xColumn: "日時", yColumn: "気圧", axis: "right" as const },
      ],
    };
    expect(seriesConfigDisplayName(config.series[0])).toBe("頭痛");
    expect(seriesConfigDisplayName(config.series[1])).toBe("気圧");
    expect(usesRightAxis(config)).toBe(true);
    expect(usesRightAxis(DEFAULT_CHART_CONFIG)).toBe(false);
  });
});

describe("スタック表示の設定", () => {
  it("旧ノート（stack を持たない）は既定の無効状態で読める", () => {
    const parsed = parseChartBlockConfig(JSON.stringify({ chartType: "line" }));
    expect(parsed.stack).toEqual(DEFAULT_STACK_CONFIG);
    expect(parsed.stack.enabled).toBe(false);
  });

  it("部分指定は残りが既定で埋まる", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({ stack: { enabled: true, order: "first-top" } })
    );
    expect(parsed.stack.enabled).toBe(true);
    expect(parsed.stack.order).toBe("first-top");
    expect(parsed.stack.normalize).toBe("max");
    expect(parsed.stack.labels).toBe("inline");
  });

  it("段間隔は範囲内に丸める（負の値で段が反転しない）", () => {
    expect(parseChartBlockConfig(JSON.stringify({ stack: { gap: -3 } })).stack.gap).toBe(
      STACK_GAP_RANGE.min
    );
    expect(parseChartBlockConfig(JSON.stringify({ stack: { gap: 99 } })).stack.gap).toBe(
      STACK_GAP_RANGE.max
    );
    expect(parseChartBlockConfig(JSON.stringify({ stack: { gap: "広め" } })).stack.gap).toBe(
      DEFAULT_STACK_CONFIG.gap
    );
  });

  it("系列の倍率は 0 以下を読み捨てる（系列が消えるのを防ぐ）", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        series: [
          { sourceBlockId: "t1", xColumn: "2θ", yColumn: "強度", scale: 5, offsetAdjust: -0.2 },
          { sourceBlockId: "t1", xColumn: "2θ", yColumn: "強度", scale: 0 },
        ],
      })
    );
    expect(parsed.series[0].scale).toBe(5);
    expect(parsed.series[0].offsetAdjust).toBe(-0.2);
    expect(parsed.series[1].scale).toBeUndefined();
  });

  it("往復（serialize → parse）で内容が変わらない", () => {
    const config = {
      ...DEFAULT_CHART_CONFIG,
      stack: {
        enabled: true,
        normalize: "none" as const,
        gap: 0.8,
        order: "first-top" as const,
        labels: "legend" as const,
        labelPosition: "bottom-left" as const,
      },
    };
    expect(parseChartBlockConfig(serializeChartBlockConfig(config))).toEqual(config);
  });
});

describe("isStackActive", () => {
  const withStack = (patch: object = {}) => ({
    ...DEFAULT_CHART_CONFIG,
    series: [{ sourceBlockId: "t1", xColumn: "2θ", yColumn: "強度" }],
    stack: { ...DEFAULT_STACK_CONFIG, enabled: true },
    ...patch,
  });

  it("有効かつ数値軸なら効く", () => {
    expect(isStackActive(withStack(), "value")).toBe(true);
    expect(isStackActive(withStack(), "time")).toBe(true);
  });

  it("無効・系列なし・分布・カテゴリ軸では効かない", () => {
    expect(isStackActive(DEFAULT_CHART_CONFIG, "value")).toBe(false);
    expect(isStackActive(withStack({ series: [] }), "value")).toBe(false);
    expect(isStackActive(withStack({ chartType: "histogram" }), "value")).toBe(false);
    expect(isStackActive(withStack(), "category")).toBe(false);
  });
});

describe("stackSeriesDisplayName", () => {
  const series = { sourceBlockId: "t1", xColumn: "2θ", yColumn: "強度" };

  it("既定はテーブル名（XRD だと全段の Y 列名が同じで区別できないため）", () => {
    expect(stackSeriesDisplayName(series, "試料 A の測定")).toBe("試料 A の測定");
  });

  it("表示名を明示すればそちらが勝つ", () => {
    expect(stackSeriesDisplayName({ ...series, label: "文献 B" }, "試料 A の測定")).toBe("文献 B");
  });

  it("テーブル名が無ければ列名に落ちる", () => {
    expect(stackSeriesDisplayName(series, undefined)).toBe("強度");
    expect(stackSeriesDisplayName(series, "  ")).toBe("強度");
  });
});

describe("素材ソース（assetSources / asset: キー）", () => {
  const options = { headerRow: 3, endRow: 120, delimiter: "tab" as const, collapseConsecutive: false };

  it("キーの往復: fileId → asset:<fileId> → fileId", () => {
    expect(assetSourceKey("f1")).toBe("asset:f1");
    expect(isAssetSourceKey("asset:f1")).toBe(true);
    expect(isAssetSourceKey("asset:")).toBe(false);
    expect(isAssetSourceKey("block-1")).toBe(false);
    expect(assetFileIdFromKey("asset:f1")).toBe("f1");
    expect(assetFileIdFromKey("block-1")).toBeNull();
  });

  it("表示名は拡張子を落とした素材名（取り込んだ表の既定キャプションと同じ規則）", () => {
    expect(assetSourceLabel({ fileName: "sample-A_XRD.txt" })).toBe("sample-A_XRD");
    expect(assetSourceLabel({ fileName: "noext" })).toBe("noext");
  });

  it("assetSources は読み方ごと往復し、旧ノート（未指定）は空で読める", () => {
    expect(parseChartBlockConfig("{}").assetSources).toEqual([]);
    const config = {
      ...DEFAULT_CHART_CONFIG,
      series: [{ sourceBlockId: "asset:f1", xColumn: "2theta", yColumn: "I" }],
      assetSources: [{ fileId: "f1", fileName: "ref.dat", options: { ...options, delimiter: "custom" as const, customDelimiter: ";" } }],
    };
    expect(parseChartBlockConfig(serializeChartBlockConfig(config)).assetSources).toEqual(config.assetSources);
  });

  it("読み方が欠けた・壊れた素材ソースは落とし、同じ fileId は先勝ち", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        assetSources: [
          { fileId: "no-options", fileName: "a.csv" },
          { fileId: "bad-rows", fileName: "b.csv", options: { ...options, headerRow: 0 } },
          { fileId: "bad-delim", fileName: "c.csv", options: { ...options, delimiter: "pipe" } },
          { fileId: "ok", fileName: "d.csv", options },
          { fileId: "ok", fileName: "dup.csv", options },
          { fileId: "", fileName: "e.csv", options },
        ],
      })
    );
    expect(parsed.assetSources).toEqual([{ fileId: "ok", fileName: "d.csv", options }]);
  });

  it("pruneAssetSources はどの系列も指さなくなった素材を落とす", () => {
    const config = {
      ...DEFAULT_CHART_CONFIG,
      series: [
        { sourceBlockId: "asset:keep", xColumn: "x", yColumn: "y" },
        { sourceBlockId: "table-1", xColumn: "x", yColumn: "y" },
      ],
      assetSources: [
        { fileId: "keep", fileName: "keep.csv", options },
        { fileId: "drop", fileName: "drop.csv", options },
      ],
    };
    const pruned = pruneAssetSources(config);
    expect(pruned.assetSources.map((a) => a.fileId)).toEqual(["keep"]);
    // 変化が無ければ同じオブジェクトを返す（無駄な再描画を起こさない）
    expect(pruneAssetSources(pruned)).toBe(pruned);
    expect(collectChartAssetFileIds(pruned)).toEqual(["keep"]);
  });

  it("suggestSeries は素材キーでもそのまま系列を組む", () => {
    const table: TableData = {
      headers: ["2theta", "I"],
      rows: [["10", "5"], ["10.5", "7"]],
    };
    expect(suggestSeries(table, "asset:f1")).toEqual([
      { sourceBlockId: "asset:f1", xColumn: "2theta", yColumn: "I" },
    ]);
  });

  it("panels は既定で 1×1・つなげない", () => {
    const config = parseChartBlockConfig("{}");
    expect(config.panels).toEqual(DEFAULT_PANELS_CONFIG);
    expect(panelCount(config)).toBe(1);
    // 旧ノート（panels を知らない JSON）も同じ既定で読める
    expect(parseChartBlockConfig('{"chartType":"line"}').panels).toEqual(DEFAULT_PANELS_CONFIG);
  });

  it("panels の分割数は範囲に丸め、壊れた値は既定に戻す", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({ panels: { rows: 99, cols: 0, joinVertical: true, joinHorizontal: "yes" } })
    );
    expect(parsed.panels.rows).toBe(PANEL_SPLIT_RANGE.max);
    expect(parsed.panels.cols).toBe(PANEL_SPLIT_RANGE.min);
    expect(parsed.panels.joinVertical).toBe(true);
    expect(parsed.panels.joinHorizontal).toBe(false);
    expect(parseChartBlockConfig('{"panels":{"rows":2.7,"cols":3}}').panels.rows).toBe(2);
  });

  it("系列の panelIndex は整数のみ拾い、枠数の範囲外は 0 に落ちる", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        series: [
          { sourceBlockId: "t", xColumn: "x", yColumn: "a", panelIndex: 2 },
          { sourceBlockId: "t", xColumn: "x", yColumn: "b", panelIndex: -1 },
          { sourceBlockId: "t", xColumn: "x", yColumn: "c" },
        ],
      })
    );
    expect(parsed.series.map((s) => s.panelIndex)).toEqual([2, undefined, undefined]);
    // 分割を減らして枠が消えても、系列は枠 0 に出るだけで消えない
    expect(seriesPanelIndex(parsed.series[0], 4)).toBe(2);
    expect(seriesPanelIndex(parsed.series[0], 2)).toBe(0);
    expect(seriesPanelIndex(undefined, 4)).toBe(0);
  });

  it("枠ごとのオフセット設定は枠 0 が stack、枠 1 以降が panelStacks", () => {
    const base = { ...DEFAULT_CHART_CONFIG, panels: { ...DEFAULT_PANELS_CONFIG, rows: 2 } };
    expect(stackConfigForPanel(base, 0)).toBe(base.stack);
    // 未設定の枠は既定（オフ）
    expect(stackConfigForPanel(base, 1)).toEqual(DEFAULT_STACK_CONFIG);

    const enabled = { ...DEFAULT_STACK_CONFIG, enabled: true, gap: 2 };
    const updated = withStackConfigForPanel(base, 1, enabled);
    expect(stackConfigForPanel(updated, 1)).toEqual(enabled);
    // 枠 0 は元のキーのまま動かない
    expect(updated.stack).toEqual(DEFAULT_STACK_CONFIG);
    expect(stackConfigForPanel(withStackConfigForPanel(base, 0, enabled), 0)).toEqual(enabled);
  });

  it("panels を足しても分割なしの設定は往復で意味が変わらない", () => {
    const legacy = JSON.stringify({
      chartType: "line",
      series: [{ sourceBlockId: "t", xColumn: "x", yColumn: "y" }],
      stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline", labelPosition: "top-right" },
    });
    const parsed = parseChartBlockConfig(legacy);
    const round = parseChartBlockConfig(serializeChartBlockConfig(parsed));
    expect(round).toEqual(parsed);
    expect(round.panels).toEqual(DEFAULT_PANELS_CONFIG);
    expect(round.panelStacks).toEqual([]);
    expect(stackConfigForPanel(round, 0).enabled).toBe(true);
  });

  it("軸設定の持ち主は、つなげた向きでは端の枠になる", () => {
    // 2×2。枠は行優先で 0=左上 1=右上 2=左下 3=右下
    const base = { ...DEFAULT_PANELS_CONFIG, rows: 2, cols: 2 };
    // つなげていなければ、どの枠も自分の設定を持つ
    expect(axisOwnerPanel(base, 3, "x")).toBe(3);
    expect(axisOwnerPanel(base, 3, "y")).toBe(3);
    // 縦につなげた列は X を共有する（持ち主は最上段）
    const joinedV = { ...base, joinVertical: true };
    expect(axisOwnerPanel(joinedV, 2, "x")).toBe(0);
    expect(axisOwnerPanel(joinedV, 3, "x")).toBe(1);
    // Y は共有しないので枠ごとのまま
    expect(axisOwnerPanel(joinedV, 3, "y")).toBe(3);
    // 横につなげた行は Y を共有する（持ち主は左端）
    const joinedH = { ...base, joinHorizontal: true };
    expect(axisOwnerPanel(joinedH, 3, "y")).toBe(2);
    expect(axisOwnerPanel(joinedH, 1, "y")).toBe(0);
  });

  it("枠の軸設定は未指定ならチャート側に落ちる", () => {
    const config = {
      ...DEFAULT_CHART_CONFIG,
      panels: { ...DEFAULT_PANELS_CONFIG, rows: 2 },
      yAxisName: "Intensity",
      yMin: "0",
    };
    // 分割した直後は、どの枠も今までと同じ設定から始まる
    expect(panelAxis(config, 1).yAxisName).toBe("Intensity");
    expect(panelAxis(config, 1).yMin).toBe("0");

    const updated = withPanelAxis(config, 1, { yAxisName: "κ (W/mK)", yMin: "" });
    expect(panelAxis(updated, 1).yAxisName).toBe("κ (W/mK)");
    // 空文字は「自動」を意味する有効な値。チャート側の "0" に落ちてはいけない
    expect(panelAxis(updated, 1).yMin).toBe("");
    // 枠 0 は動かない
    expect(panelAxis(updated, 0).yAxisName).toBe("Intensity");
    expect(updated.yAxisName).toBe("Intensity");
  });

  it("枠 0 への書き込みは既存のトップレベルのキーに入る", () => {
    const config = { ...DEFAULT_CHART_CONFIG, panels: { ...DEFAULT_PANELS_CONFIG, rows: 2 } };
    const updated = withPanelAxis(config, 0, { yAxisName: "σ (S/cm)" });
    expect(updated.yAxisName).toBe("σ (S/cm)");
    expect(updated.panelAxes).toEqual([]);
  });

  it("panelAxes は往復しても壊れない", () => {
    const config = {
      ...DEFAULT_CHART_CONFIG,
      panels: { ...DEFAULT_PANELS_CONFIG, rows: 2 },
      panelAxes: [{ yAxisName: "κ", yMin: "1", yMax: "" }],
    };
    const round = parseChartBlockConfig(serializeChartBlockConfig(config));
    expect(round.panelAxes).toEqual([{ yAxisName: "κ", yMin: "1", yMax: "" }]);
    // 壊れた要素は空として読む（描けなくなるより既定で描く）
    expect(parseChartBlockConfig('{"panelAxes":[null,{"yMin":5}]}').panelAxes).toEqual([{}, {}]);
  });
});

describe("retargetSeriesGroup / dedupeSeries / seriesForNewSource", () => {
  const target: TableData = {
    headers: ["t", "a", "b", "c", "memo"],
    rows: [
      ["1", "1", "2", "3", "x"],
      ["2", "4", "5", "6", "y"],
    ],
  };
  const s = (yColumn: string, xColumn = "時間") => ({ sourceBlockId: "old", xColumn, yColumn });

  it("同名の Y は残し、無い系列には未使用の数値列を順に割り当てる", () => {
    const out = retargetSeriesGroup([s("p"), s("b"), s("q")], "new", target);
    expect(out.map((o) => o.yColumn)).toEqual(["a", "b", "c"]);
    expect(out.every((o) => o.sourceBlockId === "new" && o.xColumn === "t")).toBe(true);
  });

  it("列を使い切ったら retargetSeries と同じ fallback", () => {
    const out = retargetSeriesGroup([s("p"), s("q"), s("r"), s("u")], "new", target);
    expect(out.map((o) => o.yColumn)).toEqual(["a", "b", "c", "a"]);
  });

  it("表が無ければ参照先だけ替える", () => {
    expect(retargetSeriesGroup([s("p")], "new", null)).toEqual([
      { sourceBlockId: "new", xColumn: "時間", yColumn: "p" },
    ]);
  });

  it("dedupeSeries は先に現れたものを残す", () => {
    const a = { sourceBlockId: "k", xColumn: "x", yColumn: "y" };
    const b = { sourceBlockId: "k", xColumn: "x", yColumn: "z" };
    expect(dedupeSeries([a, b, { ...a }])).toEqual([a, b]);
  });

  it("seriesForNewSource: 数値列が多い表は先頭から 8 本まで、8 以下はすべて", () => {
    const wide = (n: number): TableData => ({
      headers: ["x", ...Array.from({ length: n }, (_, i) => `c${i + 1}`)],
      rows: [["1", ...Array.from({ length: n }, (_, i) => String(i))]],
    });
    expect(NEW_SOURCE_MAX_SERIES).toBe(8);
    const many = seriesForNewSource(wide(20), "k");
    expect(many.map((o) => o.yColumn)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"]);
    expect(seriesForNewSource(wide(8), "k")).toHaveLength(8);
    expect(seriesForNewSource(wide(5), "k")).toHaveLength(5);
  });

  it("seriesForNewSource: 提案があればそれ、無ければ 1 本は必ず足す", () => {
    expect(seriesForNewSource(target, "k")).toHaveLength(3);
    const noNumeric: TableData = { headers: ["名前", "メモ"], rows: [["a", "b"]] };
    expect(seriesForNewSource(noNumeric, "k")).toEqual([
      { sourceBlockId: "k", xColumn: "名前", yColumn: "メモ" },
    ]);
    const single: TableData = { headers: ["v"], rows: [["1"]] };
    expect(seriesForNewSource(single, "k")).toEqual([
      { sourceBlockId: "k", xColumn: "v", yColumn: "v" },
    ]);
  });
});

describe("軸の逆向き・対数・当てた図の型の記録", () => {
  it("旧ノート（項目なし）は inverse / log を持たない", () => {
    const parsed = parseChartBlockConfig(JSON.stringify({ xAxisDetail: { showGrid: true } }));
    expect(parsed.xAxisDetail.inverse).toBeUndefined();
    expect(parsed.xAxisDetail.log).toBeUndefined();
    expect("inverse" in parsed.xAxisDetail).toBe(false);
    expect(parsed.figureType).toBeUndefined();
    expect("figureType" in parsed).toBe(false);
  });

  it("x・左 y・右 y それぞれの inverse / log を読む。真偽値以外は捨てる", () => {
    const parsed = parseChartBlockConfig(
      JSON.stringify({
        xAxisDetail: { inverse: true, log: "yes" },
        yAxisDetail: { log: true, inverse: 1 },
        yRightAxisDetail: { inverse: false },
      })
    );
    expect(parsed.xAxisDetail.inverse).toBe(true);
    expect(parsed.xAxisDetail.log).toBeUndefined();
    expect(parsed.yAxisDetail.log).toBe(true);
    expect(parsed.yAxisDetail.inverse).toBeUndefined();
    expect(parsed.yRightAxisDetail.inverse).toBe(false);
  });

  it("figureType は 3 項目とも文字列のときだけ読み、往復で保たれる", () => {
    const rec = { id: "xrd-pattern", version: "1.0.0", name: "XRD pattern" };
    const parsed = parseChartBlockConfig(JSON.stringify({ figureType: rec }));
    expect(parsed.figureType).toEqual(rec);
    expect(parseChartBlockConfig(serializeChartBlockConfig(parsed)).figureType).toEqual(rec);
    for (const bad of [null, "x", { id: "a" }, { id: 1, version: "1", name: "n" }, { id: "", version: "1", name: "n" }]) {
      expect(parseChartBlockConfig(JSON.stringify({ figureType: bad })).figureType).toBeUndefined();
    }
  });

  describe("線の描き方・誤差の列・縦横の目盛り", () => {
    const parseSeries = (extra: Record<string, unknown>) =>
      parseChartBlockConfig(
        JSON.stringify({ series: [{ sourceBlockId: "t", xColumn: "a", yColumn: "b", ...extra }] })
      ).series[0];

    it("新しい項目を読む", () => {
      const s = parseSeries({ connect: "data", step: true, area: true, errorColumn: "err" });
      expect(s).toEqual({
        sourceBlockId: "t",
        xColumn: "a",
        yColumn: "b",
        connect: "data",
        step: true,
        area: true,
        errorColumn: "err",
      });
    });

    it("知らない値・型違いは落とす（旧ノートと同じ形に戻る）", () => {
      const s = parseSeries({ connect: "zigzag", step: "yes", area: 1, errorColumn: "  " });
      expect(s).toEqual({ sourceBlockId: "t", xColumn: "a", yColumn: "b" });
      expect(parseSeries({ errorColumn: 3 }).errorColumn).toBeUndefined();
    });

    it("旧ノートの JSON を読んでも新しいキーは増えない", () => {
      const old = { sourceBlockId: "t", xColumn: "a", yColumn: "b", color: "#111111" };
      const parsed = parseChartBlockConfig(JSON.stringify({ series: [old] }));
      expect(parsed.series[0]).toEqual(old);
      expect("equalAspect" in parsed).toBe(false);
      expect(JSON.parse(serializeChartBlockConfig(parsed)).equalAspect).toBeUndefined();
    });

    it("equalAspect は真偽値だけ読み、往復で保たれる", () => {
      expect(parseChartBlockConfig(JSON.stringify({ equalAspect: true })).equalAspect).toBe(true);
      const off = parseChartBlockConfig(JSON.stringify({ equalAspect: false }));
      expect(off.equalAspect).toBe(false);
      expect(parseChartBlockConfig(serializeChartBlockConfig(off)).equalAspect).toBe(false);
      expect("equalAspect" in parseChartBlockConfig(JSON.stringify({ equalAspect: "yes" }))).toBe(false);
    });

    it("参照先を付け替えると、新しい表に無い誤差の列は外れる", () => {
      const table = { headers: ["a", "b", "e"], rows: [["1", "2", "3"]] };
      const s = { sourceBlockId: "t", xColumn: "a", yColumn: "b" };
      const kept = retargetSeriesGroup([{ ...s, errorColumn: "e" }], "u", table);
      expect(kept[0].errorColumn).toBe("e");
      const dropped = retargetSeriesGroup([{ ...s, errorColumn: "zzz" }], "u", table);
      expect("errorColumn" in dropped[0]).toBe(false);
    });
  });
});

describe("系列の数の上限", () => {
  it("2,000 本までは全部読み、それより後ろは読まない", () => {
    const series = (n: number) => Array.from({ length: n }, (_, i) => ({ sourceBlockId: "t", xColumn: "x", yColumn: `y${i}` }));
    expect(parseChartBlockConfig(JSON.stringify({ series: series(2_000) })).series).toHaveLength(2_000);
    const over = parseChartBlockConfig(JSON.stringify({ series: series(2_001) })).series;
    expect(over).toHaveLength(2_000);
    expect(over[1_999].yColumn).toBe("y1999");
  });
});

describe("同じ見出しの列の提案", () => {
  const rows = [["1", "10", "2", "20"], ["3", "30", "4", "40"]];
  it("X, Y, X, Y の並びは、2 組目の Y に 2 組目の X を使う", () => {
    const table = withUniqueHeaders({ headers: ["T", "k", "T", "k"], rows });
    expect(suggestSeries(table, "t1")).toEqual([
      { sourceBlockId: "t1", xColumn: "T", yColumn: "k" },
      { sourceBlockId: "t1", xColumn: "T (2)", yColumn: "k (2)" },
    ]);
  });
  it("組の繰り返しでなければ X は 1 列目で、X と同じ元の見出しは Y にしない", () => {
    const table = withUniqueHeaders({ headers: ["T", "k", "T", "s"], rows });
    expect(suggestSeries(table, "t1")).toEqual([
      { sourceBlockId: "t1", xColumn: "T", yColumn: "k" },
      { sourceBlockId: "t1", xColumn: "T", yColumn: "s" },
    ]);
    const same = withUniqueHeaders({ headers: ["T", "T"], rows: [["1", "2"]] });
    expect(suggestSeries(same, "t1")).toEqual([]);
  });
});
