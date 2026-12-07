// chart-type.ts（図の型の検証・当てる・今の設定から作る）のテスト

import { describe, expect, it } from "vitest";
import { DEFAULT_CHART_CONFIG, NEW_SOURCE_MAX_SERIES, parseChartBlockConfig, type ChartBlockConfig } from "./chart-config";
import {
  applyChartType,
  chartTypeFromConfig,
  chartTypeIdFromName,
  parseChartType,
  serializeChartType,
  uniqueChartTypeId,
} from "./chart-type";

const validRaw = () => ({
  format: "graphium-chart-type",
  formatVersion: 1,
  id: "reversed-x",
  version: "1.0.0",
  name: { en: "Reversed X", ja: "X 逆向き" },
  description: { en: "d", ja: "説明" },
  slots: [
    { role: "x", label: { en: "Position (mm)", ja: "位置（mm）" }, match: ["pos", "position", "two pos", "angle"] },
    { role: "y", label: { en: "Signal", ja: "信号" }, match: ["signal", "count", "amp"], multiple: true },
  ],
  config: { chartType: "line", xAxisName: "Position (mm)", xAxisDetail: { inverse: true } },
  seriesStyle: { lineWidth: "thin", showSymbol: false },
});

const base = (over: Partial<ChartBlockConfig> = {}): ChartBlockConfig => ({
  ...DEFAULT_CHART_CONFIG,
  ...over,
});

describe("parseChartType（信頼しない入力の検証）", () => {
  it("正しい型を読める", () => {
    const t = parseChartType(validRaw())!;
    expect(t.id).toBe("reversed-x");
    expect(t.name.ja).toBe("X 逆向き");
    expect(t.slots).toHaveLength(2);
    expect(t.config.xAxisDetail).toEqual({ inverse: true });
    expect(t.seriesStyle).toEqual({ lineWidth: "thin", showSymbol: false });
  });

  it("オブジェクト以外・不正な format / formatVersion は null", () => {
    for (const raw of [null, undefined, "x", 3, [], {}]) expect(parseChartType(raw)).toBeNull();
    expect(parseChartType({ ...validRaw(), format: "other" })).toBeNull();
    expect(parseChartType({ ...validRaw(), formatVersion: 2 })).toBeNull();
    expect(parseChartType({ ...validRaw(), formatVersion: "1" })).toBeNull();
  });

  it("id・version・name の不正は null", () => {
    for (const id of ["", "A", "-a", "a_b", "a".repeat(65), 3]) {
      expect(parseChartType({ ...validRaw(), id })).toBeNull();
    }
    expect(parseChartType({ ...validRaw(), version: "" })).toBeNull();
    expect(parseChartType({ ...validRaw(), version: "1".repeat(33) })).toBeNull();
    const noName: Record<string, unknown> = validRaw();
    delete noName.name;
    expect(parseChartType(noName)).toBeNull();
    expect(parseChartType({ ...validRaw(), name: { en: "" } })).toBeNull();
  });

  it("長すぎる文字列・多すぎる項目は null", () => {
    expect(parseChartType({ ...validRaw(), name: { en: "a".repeat(121), ja: "b" } })).toBeNull();
    expect(parseChartType({ ...validRaw(), description: { en: "a".repeat(501) } })).toBeNull();
    const slot = (over: object) => ({ role: "x", label: { en: "x" }, match: ["a"], ...over });
    expect(parseChartType({ ...validRaw(), slots: [slot({ label: { en: "a".repeat(121) } })] })).toBeNull();
    expect(parseChartType({ ...validRaw(), slots: [slot({ match: ["a".repeat(61)] })] })).toBeNull();
    expect(parseChartType({ ...validRaw(), slots: [slot({ match: Array(21).fill("a") })] })).toBeNull();
    expect(parseChartType({ ...validRaw(), slots: Array(9).fill(slot({})) })).toBeNull();
    expect(parseChartType({ ...validRaw(), slots: [slot({ role: "z" })] })).toBeNull();
    // 上限ちょうどは通る
    expect(parseChartType({ ...validRaw(), slots: Array(8).fill(slot({ match: Array(20).fill("a".repeat(60)) })) })).not.toBeNull();
  });

  it("name は文字列 1 つでも読める（両言語に同じ文字列）", () => {
    const t = parseChartType({ ...validRaw(), name: "My type" })!;
    expect(t.name).toEqual({ en: "My type", ja: "My type" });
  });

  it("config は許可リストだけ通し、データの参照・本文は捨てる", () => {
    const t = parseChartType({
      ...validRaw(),
      config: {
        chartType: "scatter",
        series: [{ sourceBlockId: "t1", xColumn: "a", yColumn: "b" }],
        assetSources: [{ fileId: "f" }],
        caption: "secret",
        panels: { rows: 4, cols: 4 },
        panelAxes: [{}],
        panelStacks: [{}],
        panelLegendPositions: ["bottom"],
        widthRatio: 0.5,
        figureType: { id: "x", version: "1", name: "n" },
        showFrame: false,
        yMax: "100",
      },
    })!;
    expect(t.config).toEqual({ chartType: "scatter", showFrame: false, yMax: "100", panels: { rows: 4, cols: 4 } });
  });

  it("config の値は 1 つずつ検証し、型が違うものは捨てる", () => {
    const t = parseChartType({
      ...validRaw(),
      config: {
        chartType: "pie",
        xAxisName: 3,
        xMin: "a".repeat(41),
        aspect: "constructor",
        showLegend: "yes",
        legendPosition: "nowhere",
        legendOrient: "vertical",
        xAxisKind: "value",
        xAxisDetail: { show: false, labelRotate: "45", log: true, inverse: 1 },
        yAxisDetail: "bad",
        stack: { enabled: true, gap: 99, order: "x", labelPosition: "top-left" },
      },
    })!;
    expect(t.config).toEqual({
      legendOrient: "vertical",
      xAxisKind: "value",
      xAxisDetail: { show: false, log: true },
      stack: { enabled: true, gap: 5, labelPosition: "top-left" },
    });
  });

  it("seriesStyle は許可リストだけ。範囲外の値・許可外のキーは捨てる", () => {
    const t = parseChartType({
      ...validRaw(),
      seriesStyle: {
        lineType: "dashed",
        lineWidth: "huge",
        symbolSize: "large",
        barWidth: "wide",
        type: "bar",
        color: "#ff0000",
        label: "x",
        sourceBlockId: "t1",
        yColumn: "b",
      },
    })!;
    expect(t.seriesStyle).toEqual({ lineType: "dashed", symbolSize: "large", barWidth: "wide", type: "bar" });
  });

  it("__proto__・constructor などのキーで汚染されない", () => {
    const text = `{
      "format":"graphium-chart-type","formatVersion":1,"id":"p","version":"1","name":"n",
      "__proto__":{"polluted":true},
      "config":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},
        "xAxisDetail":{"__proto__":{"polluted":true},"inverse":true},"chartType":"line"},
      "seriesStyle":{"__proto__":{"polluted":true},"lineType":"dotted"},
      "slots":[{"role":"x","label":"x","match":["a"],"__proto__":{"polluted":true}}]
    }`;
    const t = parseChartType(JSON.parse(text))!;
    expect(t).not.toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((t.config as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(t.config)).toBe(Object.prototype);
    expect(t.config.xAxisDetail).toEqual({ inverse: true });
    expect(t.seriesStyle).toEqual({ lineType: "dotted" });
    expect(Object.keys(t.slots[0])).toEqual(["role", "label", "match"]);
    // プロトタイプ上の format（継承）は読まない
    const inherited = Object.create({ ...validRaw() });
    expect(parseChartType(inherited)).toBeNull();
  });
});

describe("applyChartType", () => {
  const xrd = parseChartType(validRaw())!;
  const cols = (m: Record<string, string[]>) => new Map(Object.entries(m));

  it("config を重ね、seriesStyle を各系列に当てる。figureType を記録する", () => {
    const config = base({
      yAxisName: "keep",
      xAxisDetail: { ...DEFAULT_CHART_CONFIG.xAxisDetail, showGrid: true },
      series: [
        { sourceBlockId: "t1", xColumn: "a", yColumn: "b", color: "#111111" },
        { sourceBlockId: "t2", xColumn: "c", yColumn: "d" },
      ],
    });
    const out = applyChartType(config, xrd, cols({}));
    expect(out.xAxisName).toBe("Position (mm)");
    expect(out.yAxisName).toBe("keep");
    // 軸の詳細は項目ごとに重なる（指定していない showGrid は今のまま）
    expect(out.xAxisDetail.showGrid).toBe(true);
    expect(out.xAxisDetail.inverse).toBe(true);
    expect(out.series.map((s) => [s.lineWidth, s.showSymbol])).toEqual([["thin", false], ["thin", false]]);
    expect(out.series[0].color).toBe("#111111");
    expect(out.figureType).toEqual({ id: "reversed-x", version: "1.0.0", name: "Reversed X" });
  });

  it("locale が ja なら記録の名前も日本語", () => {
    const out = applyChartType(base(), xrd, cols({}), "ja");
    expect(out.figureType?.name).toBe("X 逆向き");
  });

  it("データの参照・本文は型から入らない（系列が空なら列の割り当てもしない）", () => {
    const out = applyChartType(base({ caption: "mine" }), xrd, cols({ t1: ["pos", "Signal"] }));
    expect(out.series).toEqual([]);
    expect(out.caption).toBe("mine");
  });

  it("列の自動割り当て: X 列を決め、既存の系列は残したまま Y の一致列の系列を足す", () => {
    const config = base({
      series: [{ sourceBlockId: "t1", xColumn: "col0", yColumn: "col1", color: "#222222", label: "L" }],
    });
    const out = applyChartType(
      config,
      xrd,
      cols({ t1: ["Two Position (mm)", "Signal (a.u.)", "Count", "note", "col0", "col1"] })
    );
    expect(out.series.map((s) => [s.xColumn, s.yColumn])).toEqual([
      ["Two Position (mm)", "col1"],
      ["Two Position (mm)", "Signal (a.u.)"],
      ["Two Position (mm)", "Count"],
    ]);
    // 既存の系列の色・名前・列は保たれ、見た目だけが当たる
    expect(out.series[0]).toMatchObject({ yColumn: "col1", color: "#222222", label: "L", lineWidth: "thin" });
    // 足した系列は参照先・列・見た目だけ（色・名前は持たない）
    expect(out.series[1].color).toBeUndefined();
    expect(out.series[1].label).toBeUndefined();
    expect(out.series.every((s) => s.lineWidth === "thin" && s.showSymbol === false)).toBe(true);
  });

  it("既存の系列が一致列をすでに使っていれば、何も足さない（色・名前もそのまま）", () => {
    const config = base({
      series: [{ sourceBlockId: "t1", xColumn: "pos", yColumn: "Signal", color: "#333333", label: "S1" }],
    });
    const out = applyChartType(config, xrd, cols({ t1: ["pos", "Signal", "Count"] }));
    expect(out.series).toHaveLength(1);
    expect(out.series[0]).toMatchObject({ yColumn: "Signal", color: "#333333", label: "S1", lineWidth: "thin" });
  });

  it("足したあとの系列数は全体で NEW_SOURCE_MAX_SERIES まで（数百列の表でも）", () => {
    const wide = ["pos", ...Array.from({ length: 300 }, (_, i) => `count_${i}`)];
    const one = applyChartType(base({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "z" }] }), xrd, cols({ t1: wide }));
    expect(one.series).toHaveLength(NEW_SOURCE_MAX_SERIES);
    expect(one.series[0].yColumn).toBe("z");
    // 別の source の系列も数えて上限を超えない
    const mixed = applyChartType(
      base({
        series: [
          { sourceBlockId: "t1", xColumn: "x", yColumn: "z" },
          { sourceBlockId: "t2", xColumn: "u", yColumn: "v" },
          { sourceBlockId: "t2", xColumn: "u", yColumn: "w" },
        ],
      }),
      xrd,
      cols({ t1: wide })
    );
    expect(mixed.series).toHaveLength(NEW_SOURCE_MAX_SERIES);
    // すでに上限なら足さない
    const full = Array.from({ length: NEW_SOURCE_MAX_SERIES }, (_, i) => ({ sourceBlockId: "t1", xColumn: "x", yColumn: `y${i}` }));
    expect(applyChartType(base({ series: full }), xrd, cols({ t1: wide })).series).toHaveLength(NEW_SOURCE_MAX_SERIES);
  });

  it("大文字小文字・空白・記号を無視して一致する", () => {
    const config = base({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }] });
    const out = applyChartType(config, xrd, cols({ t1: ["POS/mm", "S I G N A L"] }));
    expect(out.series.map((s) => [s.xColumn, s.yColumn])).toEqual([["POS/mm", "y"], ["POS/mm", "S I G N A L"]]);
  });

  it("一致する列が無ければ列は変えない", () => {
    const config = base({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }] });
    const out = applyChartType(config, xrd, cols({ t1: ["time", "temp"] }));
    expect(out.series.map((s) => [s.xColumn, s.yColumn])).toEqual([["x", "y"]]);
    expect(out.series[0].lineWidth).toBe("thin");
  });

  it("X だけ一致して Y が一致しなければ、X だけ変える", () => {
    const config = base({
      series: [
        { sourceBlockId: "t1", xColumn: "x", yColumn: "p" },
        { sourceBlockId: "t1", xColumn: "x", yColumn: "q" },
      ],
    });
    const out = applyChartType(config, xrd, cols({ t1: ["pos", "p", "q"] }));
    expect(out.series.map((s) => [s.xColumn, s.yColumn])).toEqual([["pos", "p"], ["pos", "q"]]);
  });

  it("multiple でない y スロットは 1 列だけ", () => {
    const single = parseChartType({
      ...validRaw(),
      slots: [{ role: "y", label: "y", match: ["signal", "count"] }],
    })!;
    const config = base({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "p" }] });
    const out = applyChartType(config, single, cols({ t1: ["Signal", "Count"] }));
    expect(out.series.map((s) => s.yColumn)).toEqual(["p", "Signal"]);
  });

  it("別の source の系列は触らず、足すのは最初の source の分だけ", () => {
    const config = base({
      series: [
        { sourceBlockId: "t1", xColumn: "x", yColumn: "p" },
        { sourceBlockId: "t2", xColumn: "u", yColumn: "v", color: "#444444" },
        { sourceBlockId: "t1", xColumn: "x", yColumn: "q" },
      ],
    });
    const out = applyChartType(config, xrd, cols({ t1: ["pos", "Signal"], t2: ["pos", "Signal"] }));
    expect(out.series.map((s) => [s.sourceBlockId, s.xColumn, s.yColumn])).toEqual([
      ["t1", "pos", "p"],
      ["t2", "u", "v"],
      ["t1", "pos", "q"],
      ["t1", "pos", "Signal"],
    ]);
    expect(out.series[1].color).toBe("#444444");
    expect(out.series[1].lineWidth).toBe("thin");
  });
});

describe("文字列の掃除・値の丸め・id", () => {
  const BIDI = String.fromCodePoint(0x202e, 0x2066, 0x200f);
  it("名前・説明・ラベル・match・軸名・version から制御文字・改行・双方向制御文字を除く", () => {
    const t = parseChartType({
      ...validRaw(),
      version: `1.${BIDI}0\n`,
      name: { en: `A${BIDI}B\nC\u0000`, ja: "x" },
      description: `d${BIDI}\r\ne`,
      slots: [{ role: "x", label: `l${BIDI}\n`, match: [`m${BIDI}\n1`] }],
      config: { xAxisName: `ax${BIDI}\n` },
    })!;
    expect(t.version).toBe("1.0");
    expect(t.name.en).toBe("ABC");
    expect(t.description!.en).toBe("de");
    expect(t.slots[0].label.en).toBe("l");
    expect(t.slots[0].match).toEqual(["m1"]);
    expect(t.config.xAxisName).toBe("ax");
  });

  it("範囲の文字列（xMin など）からも制御文字・改行・双方向制御文字を除く", () => {
    const t = parseChartType({
      ...validRaw(),
      config: { xMin: `1${BIDI}\n0`, xMax: "5", yMin: `\u00002`, yMax: "9", yRightMin: `3${BIDI}`, yRightMax: "4\n" },
    })!;
    expect(t.config).toMatchObject({ xMin: "10", xMax: "5", yMin: "2", yMax: "9", yRightMin: "3", yRightMax: "4" });
  });

  it("version が掃除したあと空なら読み込まない", () => {
    expect(parseChartType({ ...validRaw(), version: BIDI })).toBeNull();
  });

  it("labelRotate は -90〜90 に丸める（型もノートも）", () => {
    const t = parseChartType({ ...validRaw(), config: { xAxisDetail: { labelRotate: 400 }, yAxisDetail: { labelRotate: -1e9 } } })!;
    expect(t.config.xAxisDetail?.labelRotate).toBe(90);
    expect(t.config.yAxisDetail?.labelRotate).toBe(-90);
    expect(parseChartBlockConfig(JSON.stringify({ xAxisDetail: { labelRotate: 7200 } })).xAxisDetail.labelRotate).toBe(90);
    expect(parseChartBlockConfig(JSON.stringify({ xAxisDetail: { labelRotate: 45 } })).xAxisDetail.labelRotate).toBe(45);
  });

  it("figureType の記録: id の形が違えば捨て、名前・版は掃除する", () => {
    const rec = (over: object) =>
      parseChartBlockConfig(JSON.stringify({ figureType: { id: "ok-1", version: "1", name: "n", ...over } })).figureType;
    expect(rec({})).toEqual({ id: "ok-1", version: "1", name: "n" });
    expect(rec({ id: "Bad_ID" })).toBeUndefined();
    expect(rec({ id: "a".repeat(65) })).toBeUndefined();
    expect(rec({ name: `n${BIDI}\n2`, version: `v${BIDI}` })).toEqual({ id: "ok-1", version: "v", name: "n2" });
    expect(rec({ name: BIDI })).toBeUndefined();
  });

  it("uniqueChartTypeId: copy は -copy / -copy-2…、number は -2 / -3…、長さは 64 以内", () => {
    expect(uniqueChartTypeId("a", new Set(), "copy")).toBe("a-copy");
    expect(uniqueChartTypeId("a", new Set(["a-copy", "a-copy-2"]), "copy")).toBe("a-copy-3");
    expect(uniqueChartTypeId("a", new Set(["a"]), "number")).toBe("a-2");
    expect(uniqueChartTypeId("a", new Set(["a-2", "a-3"]), "number")).toBe("a-4");
    const long = uniqueChartTypeId("a".repeat(64), new Set(), "copy");
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.endsWith("-copy")).toBe(true);
  });
});

describe("chartTypeFromConfig と往復", () => {
  it("今の設定から型を作り、serialize → parse → apply で同じ見た目になる", () => {
    const config = base({
      chartType: "line",
      xAxisName: "Wavenumber",
      yAxisName: "T (%)",
      aspect: "wide",
      showFrame: false,
      xAxisDetail: { ...DEFAULT_CHART_CONFIG.xAxisDetail, inverse: true },
      yAxisDetail: { ...DEFAULT_CHART_CONFIG.yAxisDetail, log: true },
      series: [
        { sourceBlockId: "t1", xColumn: "wn", yColumn: "T1", lineType: "dashed", lineWidth: "thin", showSymbol: false },
        { sourceBlockId: "t1", xColumn: "wn", yColumn: "T2" },
      ],
    });
    const type = chartTypeFromConfig(config, { id: "my-type", version: "1.0.0", name: "My type" }, () => ["wn", "T1", "T2"])!;
    expect(type.slots.map((s) => [s.role, s.match])).toEqual([["x", ["wn"]], ["y", ["T1", "T2"]]]);
    expect(type.seriesStyle).toEqual({ lineType: "dashed", lineWidth: "thin", showSymbol: false });
    expect("series" in type.config).toBe(false);

    const reparsed = parseChartType(JSON.parse(serializeChartType(type)))!;
    expect(reparsed).toEqual(type);

    // 空の設定に、同じ列を持つ系列だけ置いて当てると、見た目が元と揃う
    const target = base({ series: [{ sourceBlockId: "t9", xColumn: "?", yColumn: "?" }] });
    const out = applyChartType(target, reparsed, new Map([["t9", ["wn", "T1", "T2"]]]));
    expect(out.xAxisName).toBe("Wavenumber");
    expect(out.aspect).toBe("wide");
    expect(out.showFrame).toBe(false);
    expect(out.xAxisDetail).toEqual(config.xAxisDetail);
    expect(out.yAxisDetail).toEqual(config.yAxisDetail);
    // 既存の系列（?）は残り、一致列の系列が足される
    expect(out.series.map((s) => [s.xColumn, s.yColumn, s.lineType, s.lineWidth, s.showSymbol])).toEqual([
      ["wn", "?", "dashed", "thin", false],
      ["wn", "T1", "dashed", "thin", false],
      ["wn", "T2", "dashed", "thin", false],
    ]);
  });

  it("id が不正なら null。系列が無くても作れる（slots は空）", () => {
    expect(chartTypeFromConfig(base(), { id: "Bad Id", version: "1", name: "x" })).toBeNull();
    const t = chartTypeFromConfig(base(), { id: "empty", version: "1", name: "x" })!;
    expect(t.slots).toEqual([]);
  });

  it("名前から id を作る", () => {
    expect(chartTypeIdFromName("My  type!")).toBe("my-type");
    expect(chartTypeIdFromName("日本語だけ", 1)).toBe("type-1");
    expect(chartTypeIdFromName("a".repeat(100)).length).toBeLessThanOrEqual(64);
  });

  it("当てた結果は設定のパースを通った形（再パースしても変わらない）", () => {
    const type = parseChartType(validRaw())!;
    const out = applyChartType(base({ series: [{ sourceBlockId: "t", xColumn: "a", yColumn: "b" }] }), type, new Map());
    expect(parseChartBlockConfig(JSON.stringify(out))).toEqual(out);
  });
});

describe("図の型: 線の描き方・誤差の列・縦横の目盛り", () => {
  it("seriesStyle の許可リストに connect・step・area が入り、値は決まった型だけ通す", () => {
    const t = parseChartType({
      ...validRaw(),
      seriesStyle: { connect: "data", step: true, area: false },
    })!;
    expect(t.seriesStyle).toEqual({ connect: "data", step: true, area: false });
    const bad = parseChartType({
      ...validRaw(),
      seriesStyle: { connect: "other", step: "yes", area: 1 },
    })!;
    expect(bad.seriesStyle).toEqual({});
  });

  it("型は errorColumn を直接書けない（seriesStyle に入れても捨てる）", () => {
    const t = parseChartType({ ...validRaw(), seriesStyle: { errorColumn: "err", lineWidth: "thin" } })!;
    expect(t.seriesStyle).toEqual({ lineWidth: "thin" });
    const out = applyChartType(
      base({ series: [{ sourceBlockId: "t1", xColumn: "a", yColumn: "b" }] }),
      t,
      new Map()
    );
    expect(out.series[0].errorColumn).toBeUndefined();
  });

  it("config の許可リストに equalAspect が入る（真偽値だけ）", () => {
    expect(parseChartType({ ...validRaw(), config: { equalAspect: true } })!.config.equalAspect).toBe(true);
    expect(parseChartType({ ...validRaw(), config: { equalAspect: "yes" } })!.config.equalAspect).toBeUndefined();
    const out = applyChartType(base(), parseChartType({ ...validRaw(), config: { equalAspect: true } })!, new Map());
    expect(out.equalAspect).toBe(true);
  });

  it("slots の role に error を足せる。上限と掃除は他と同じ", () => {
    const slot = { role: "error", label: { en: "Err\u0007or", ja: "誤差" }, match: ["err", "sigma"] };
    const t = parseChartType({ ...validRaw(), slots: [slot] })!;
    expect(t.slots[0].role).toBe("error");
    expect(t.slots[0].label.en).toBe("Error");
    expect(parseChartType({ ...validRaw(), slots: [{ ...slot, role: "z" }] })).toBeNull();
    expect(parseChartType({ ...validRaw(), slots: [{ ...slot, match: ["a".repeat(61)] }] })).toBeNull();
    expect(
      parseChartType({ ...validRaw(), slots: [{ ...slot, match: Array.from({ length: 21 }, () => "e") }] })
    ).toBeNull();
  });

  describe("applyChartType: error スロットの割り当て", () => {
    const errType = (match: string[] = ["err"]) =>
      parseChartType({
        ...validRaw(),
        slots: [{ role: "error", label: { en: "Error", ja: "誤差" }, match }],
      })!;
    const one = (over: Record<string, unknown> = {}) => ({
      sourceBlockId: "t1",
      xColumn: "pos",
      yColumn: "signal",
      ...over,
    });

    it("系列が 1 本で、一致する列がちょうど 1 つなら errorColumn にする", () => {
      const out = applyChartType(
        base({ series: [one({ color: "#112233", label: "mine" })] }),
        errType(),
        new Map([["t1", ["pos", "signal", "signal_err"]]])
      );
      expect(out.series).toHaveLength(1);
      expect(out.series[0]).toMatchObject({
        errorColumn: "signal_err",
        color: "#112233",
        label: "mine",
        yColumn: "signal",
        xColumn: "pos",
      });
    });

    it("参照先ごとに判定する", () => {
      const out = applyChartType(
        base({ series: [one(), one({ sourceBlockId: "t2" })] }),
        errType(),
        new Map([
          ["t1", ["pos", "signal", "err"]],
          ["t2", ["pos", "signal", "err"]],
        ])
      );
      expect(out.series.map((s) => s.errorColumn)).toEqual(["err", "err"]);
    });

    it("同じ参照先に系列が 2 本以上なら何もしない", () => {
      const out = applyChartType(
        base({ series: [one(), one({ yColumn: "other" })] }),
        errType(),
        new Map([["t1", ["pos", "signal", "other", "err"]]])
      );
      expect(out.series.map((s) => s.errorColumn)).toEqual([undefined, undefined]);
    });

    it("すでに errorColumn があれば変えない", () => {
      const out = applyChartType(
        base({ series: [one({ errorColumn: "mine" })] }),
        errType(),
        new Map([["t1", ["pos", "signal", "err", "mine"]]])
      );
      expect(out.series[0].errorColumn).toBe("mine");
    });

    it("一致する列が 0 個・2 個以上なら何もしない", () => {
      const cols = (c: string[]) => new Map([["t1", c]]);
      expect(applyChartType(base({ series: [one()] }), errType(), cols(["pos", "signal"])).series[0].errorColumn).toBeUndefined();
      expect(
        applyChartType(base({ series: [one()] }), errType(), cols(["pos", "signal", "err1", "err2"])).series[0].errorColumn
      ).toBeUndefined();
    });

    it("X・Y に使っている列は誤差の列にしない", () => {
      const out = applyChartType(
        base({ series: [one({ yColumn: "err_signal" })] }),
        errType(),
        new Map([["t1", ["pos", "err_signal"]]])
      );
      expect(out.series[0].errorColumn).toBeUndefined();
    });
  });

  describe("applyChartType: group スロットの割り当て（箱ひげ図）", () => {
    const groupType = (config: Record<string, unknown> = { chartType: "box" }, match: string[] = ["flour", "group"]) =>
      parseChartType({
        ...validRaw(),
        config,
        slots: [{ role: "group", label: { en: "Group", ja: "グループ" }, match }],
      })!;
    const one = (over: Record<string, unknown> = {}) => ({ sourceBlockId: "t1", xColumn: "run", yColumn: "height", ...over });
    const cols = (list: string[]) => new Map([["t1", list]]);

    it("slots の role に group を書ける", () => {
      expect(groupType().slots[0].role).toBe("group");
    });

    it("箱ひげ図の型なら、一致した列を各系列の groupColumn にする（先に書いた語を優先）", () => {
      const out = applyChartType(
        base({ series: [one(), one({ yColumn: "weight" })] }),
        groupType(),
        cols(["run", "group_id", "flour", "height", "weight"])
      );
      expect(out.chartType).toBe("box");
      expect(out.series.map((s) => s.groupColumn)).toEqual(["flour", "flour"]);
    });

    it("すでにグループがある系列は変えない。Y の列はグループにしない。一致が無ければ何もしない", () => {
      const kept = applyChartType(base({ chartType: "box", series: [one({ groupColumn: "oven" })] }), groupType(), cols(["run", "flour", "oven", "height"]));
      expect(kept.series[0].groupColumn).toBe("oven");
      const notY = applyChartType(base({ series: [one({ yColumn: "flour" })] }), groupType(), cols(["run", "flour"]));
      expect(notY.series[0].groupColumn).toBeUndefined();
      const none = applyChartType(base({ series: [one()] }), groupType(), cols(["run", "height"]));
      expect(none.series[0].groupColumn).toBeUndefined();
    });

    it("箱ひげ図にならない型では、group スロットがあっても割り当てない", () => {
      const out = applyChartType(base({ series: [one()] }), groupType({ chartType: "line" }), cols(["run", "flour", "height"]));
      expect(out.series[0].groupColumn).toBeUndefined();
    });

    it("chartTypeFromConfig: 箱ひげ図のグループの列を group スロットに入れ、当て直すと同じ列になる", () => {
      const type = chartTypeFromConfig(
        base({ chartType: "box", series: [one({ groupColumn: "flour" })] }),
        { id: "grouped-box", version: "1", name: "n" }
      )!;
      expect(type.slots.find((s) => s.role === "group")!.match).toEqual(["flour"]);
      const out = applyChartType(base({ series: [one()] }), type, cols(["run", "flour", "height"]));
      expect(out.series[0].groupColumn).toBe("flour");
      const line = chartTypeFromConfig(
        base({ chartType: "line", series: [one({ groupColumn: "flour" })] }),
        { id: "not-box", version: "1", name: "n" }
      )!;
      expect(line.slots.some((s) => s.role === "group")).toBe(false);
    });
  });

  describe("chartTypeFromConfig", () => {
    it("最初の系列の errorColumn を match にした error スロットを作り、線の描き方を seriesStyle に入れる", () => {
      const type = chartTypeFromConfig(
        base({
          series: [{ sourceBlockId: "t1", xColumn: "pos", yColumn: "sig", errorColumn: "sig_err", connect: "data", step: true, area: true }],
          equalAspect: true,
        }),
        { id: "with-error", version: "1", name: "n" }
      )!;
      const slot = type.slots.find((s) => s.role === "error")!;
      expect(slot.match).toEqual(["sig_err"]);
      expect(type.seriesStyle).toEqual({ connect: "data", step: true, area: true });
      expect(type.seriesStyle).not.toHaveProperty("errorColumn");
      expect(type.config.equalAspect).toBe(true);
    });

    it("誤差の列が無ければ error スロットは作らない。実在しない列は入れない", () => {
      const none = chartTypeFromConfig(base({ series: [{ sourceBlockId: "t1", xColumn: "a", yColumn: "b" }] }), {
        id: "x",
        version: "1",
        name: "n",
      })!;
      expect(none.slots.some((s) => s.role === "error")).toBe(false);
      expect("equalAspect" in none.config).toBe(false);
      const gone = chartTypeFromConfig(
        base({ series: [{ sourceBlockId: "t1", xColumn: "a", yColumn: "b", errorColumn: "e" }] }),
        { id: "x", version: "1", name: "n" },
        () => ["a", "b"]
      )!;
      expect(gone.slots.some((s) => s.role === "error")).toBe(false);
    });

    it("往復: 作った型を別の表に当てると、同じ形の図になる", () => {
      const type = chartTypeFromConfig(
        base({
          series: [{ sourceBlockId: "t1", xColumn: "pos", yColumn: "sig", errorColumn: "sig_err", step: true }],
          equalAspect: true,
        }),
        { id: "round", version: "1", name: "n" }
      )!;
      const reparsed = parseChartType(JSON.parse(serializeChartType(type)))!;
      const out = applyChartType(
        base({ series: [{ sourceBlockId: "t9", xColumn: "pos", yColumn: "sig" }] }),
        reparsed,
        new Map([["t9", ["pos", "sig", "sig_err"]]])
      );
      expect(out.series[0]).toMatchObject({ errorColumn: "sig_err", step: true });
      expect(out.equalAspect).toBe(true);
      expect(parseChartBlockConfig(JSON.stringify(out))).toEqual(out);
    });
  });
});

describe("枠の分割（panels）", () => {
  const raw = (panels: unknown) => ({ ...validRaw(), config: { panels } });
  const series = (n: number, over: object[] = []) =>
    Array.from({ length: n }, (_, i) => ({
      sourceBlockId: "t1",
      xColumn: "x",
      yColumn: `y${i}`,
      color: `#00000${i}`,
      label: `s${i}`,
      ...(over[i] ?? {}),
    }));
  const typeOf = (panels: object) => parseChartType(raw(panels))!;

  it("parse: 範囲内の項目だけ読み、不正な値・許可外のキーは捨てる", () => {
    expect(parseChartType(raw({ rows: 3, cols: 2, joinVertical: true, showPanelLabels: true, labelPosition: "top-right" }))!.config.panels)
      .toEqual({ rows: 3, cols: 2, joinVertical: true, showPanelLabels: true, labelPosition: "top-right" });
    const bad = parseChartType(
      raw({ rows: 5, cols: 0, joinVertical: "yes", joinHorizontal: 1, labelPosition: "middle", panelAxes: [{}], panelStacks: [], panelLegendPositions: [] })
    )!;
    expect(bad.config.panels).toEqual({});
    expect(parseChartType(raw({ rows: 2.5 }))!.config.panels).toEqual({});
    expect(parseChartType(raw({ rows: "2" }))!.config.panels).toEqual({});
    expect(parseChartType(raw({ cols: 2 }))!.config.panels).toEqual({ cols: 2 });
    expect(parseChartType(raw("x"))!.config.panels).toBeUndefined();
  });

  it("分けていない図に 3 × 1 を当てると系列が枠 0・1・2 に入り、色・ラベル・列は変わらない", () => {
    const cfg = base({ series: series(3) });
    const out = applyChartType(cfg, typeOf({ rows: 3, cols: 1 }), new Map());
    expect(out.panels).toMatchObject({ rows: 3, cols: 1 });
    expect(out.series.map((s) => s.panelIndex)).toEqual([0, 1, 2]);
    out.series.forEach((s, i) => {
      expect(s).toMatchObject({ color: `#00000${i}`, label: `s${i}`, xColumn: "x", yColumn: `y${i}` });
    });
  });

  it("系列が枠より多ければ最後の枠に入る", () => {
    const out = applyChartType(base({ series: series(4) }), typeOf({ rows: 3, cols: 1 }), new Map());
    expect(out.series.map((s) => s.panelIndex)).toEqual([0, 1, 2, 2]);
  });

  it("すでに分けてある図は振り直さない", () => {
    const cfg = base({ series: series(3, [{}, { panelIndex: 1 }, {}]) });
    const out = applyChartType(cfg, typeOf({ rows: 3, cols: 1 }), new Map());
    expect(out.series.map((s) => s.panelIndex)).toEqual([undefined, 1, undefined]);
  });

  it("枠の数が 1 の型では panelIndex を触らない", () => {
    const cfg = base({ series: series(2, [{}, { panelIndex: 1 }]) });
    const out = applyChartType(cfg, typeOf({ rows: 1, cols: 1 }), new Map());
    expect(out.series.map((s) => s.panelIndex)).toEqual([undefined, 1]);
    const plain = applyChartType(base({ series: series(2) }), parseChartType(validRaw())!, new Map());
    expect(plain.series.map((s) => s.panelIndex)).toEqual([undefined, undefined]);
  });

  it("列の手がかりで足した系列も振り分けの対象になる", () => {
    const t = parseChartType({
      ...validRaw(),
      slots: [{ role: "y", label: "y", match: ["extra"], multiple: true }],
      config: { panels: { rows: 2, cols: 1 } },
    })!;
    const out = applyChartType(base({ series: series(1) }), t, new Map([["t1", ["x", "y0", "extra"]]]));
    expect(out.series.map((s) => s.yColumn)).toEqual(["y0", "extra"]);
    expect(out.series.map((s) => s.panelIndex)).toEqual([0, 1]);
  });

  it("部分指定は今の設定に項目ごとに重なる", () => {
    const cfg = base({ series: series(1), panels: { ...base().panels, joinVertical: true, showPanelLabels: true } });
    const out = applyChartType(cfg, typeOf({ rows: 2 }), new Map());
    expect(out.panels).toMatchObject({ rows: 2, cols: 1, joinVertical: true, showPanelLabels: true });
  });

  it("chartTypeFromConfig: 分けている図だけ panels を含み、往復で同じ枠になる", () => {
    const split = base({ series: series(3), panels: { ...base().panels, rows: 3, joinVertical: true } });
    const type = chartTypeFromConfig(split, { id: "t", version: "1", name: "t" })!;
    expect(type.config.panels).toMatchObject({ rows: 3, cols: 1, joinVertical: true });
    const back = applyChartType(base({ series: series(3) }), parseChartType(JSON.parse(serializeChartType(type)))!, new Map());
    expect(back.panels).toEqual(split.panels);
    expect(back.series.map((s) => s.panelIndex)).toEqual([0, 1, 2]);
    expect(chartTypeFromConfig(base({ series: series(1) }), { id: "t", version: "1", name: "t" })!.config.panels).toBeUndefined();
    // 1 × 1 でも既定と違えば含める
    const labelled = base({ series: series(1), panels: { ...base().panels, showPanelLabels: true } });
    expect(chartTypeFromConfig(labelled, { id: "t", version: "1", name: "t" })!.config.panels).toMatchObject({ rows: 1, cols: 1, showPanelLabels: true });
  });
});

describe("図の型: 積み上げ・系列ごとの上書き（左右の Y 軸・種類の混在）", () => {
  const two = (): ChartBlockConfig =>
    base({
      chartType: "bar",
      series: [
        { sourceBlockId: "t1", xColumn: "x", yColumn: "a", color: "#111111" },
        { sourceBlockId: "t1", xColumn: "x", yColumn: "b", axis: "right" },
      ],
    });
  const typeWith = (extra: Record<string, unknown>) => parseChartType({ ...validRaw(), slots: [], ...extra });

  it("seriesStyle.stacked は全系列に当たる", () => {
    const t = typeWith({ config: { chartType: "bar" }, seriesStyle: { stacked: true } })!;
    expect(t.seriesStyle.stacked).toBe(true);
    const out = applyChartType(two(), t, new Map());
    expect(out.series.map((s) => s.stacked)).toEqual([true, true]);
  });

  it("perSeries は並び順に重なり、axis の left は右の軸を外す", () => {
    const t = typeWith({ perSeries: [{ axis: "right", type: "line" }, { axis: "left" }] })!;
    const out = applyChartType(two(), t, new Map());
    expect(out.series[0]).toMatchObject({ axis: "right", type: "line", color: "#111111" });
    expect(out.series[1].axis).toBeUndefined();
  });

  it("perSeries は seriesStyle より後に効く。系列より長い分は無視する", () => {
    const t = typeWith({ seriesStyle: { lineWidth: "thin" }, perSeries: [{}, { lineWidth: "thick" }, { axis: "right" }] })!;
    const out = applyChartType(two(), t, new Map());
    expect(out.series.map((s) => s.lineWidth)).toEqual(["thin", "thick"]);
    expect(out.series).toHaveLength(2);
  });

  it("perSeries の検証: 配列でない・9 個以上は読み込まない。許可外のキー・値は捨て、末尾の空は落とす", () => {
    expect(typeWith({ perSeries: { axis: "right" } })).toBeNull();
    expect(typeWith({ perSeries: Array.from({ length: 9 }, () => ({})) })).toBeNull();
    const t = typeWith({ perSeries: [{ axis: "up", color: "#f00", sourceBlockId: "x" }, { axis: "right", stacked: "yes" }, 3, {}] })!;
    expect(t.perSeries).toEqual([{}, { axis: "right" }]);
    expect(typeWith({ perSeries: [{}, {}] })!.perSeries).toBeUndefined();
  });

  it("__proto__ のキーで汚染されない", () => {
    const t = typeWith({ perSeries: JSON.parse('[{"__proto__":{"polluted":true},"axis":"right"}]') })!;
    expect(t.perSeries).toEqual([{ axis: "right" }]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("chartTypeFromConfig: 系列ごとの違いと右の軸を perSeries に書き、往復で同じ見た目になる", () => {
    const cfg = base({
      chartType: "bar",
      yRightAxisName: "Rate",
      series: [
        { sourceBlockId: "t1", xColumn: "x", yColumn: "a", stacked: true },
        { sourceBlockId: "t1", xColumn: "x", yColumn: "b", stacked: true },
        { sourceBlockId: "t1", xColumn: "x", yColumn: "c", type: "line", axis: "right", stacked: true },
      ],
    });
    const type = chartTypeFromConfig(cfg, { id: "t", version: "1", name: "t" })!;
    expect(type.seriesStyle.stacked).toBe(true);
    expect(type.perSeries).toEqual([{}, {}, { type: "line", axis: "right" }]);
    const plain = base({ series: cfg.series.map(({ sourceBlockId, xColumn, yColumn }) => ({ sourceBlockId, xColumn, yColumn })) });
    const back = applyChartType(plain, parseChartType(JSON.parse(serializeChartType(type)))!, new Map());
    expect(back.series.map((s) => [s.stacked, s.type, s.axis])).toEqual([
      [true, undefined, undefined],
      [true, undefined, undefined],
      [true, "line", "right"],
    ]);
    expect(back.yRightAxisName).toBe("Rate");
  });

  it("系列がそろっていれば perSeries は書かない", () => {
    const type = chartTypeFromConfig(base({ series: two().series.map((s) => ({ ...s, axis: undefined })) }), { id: "t", version: "1", name: "t" })!;
    expect(type.perSeries).toBeUndefined();
  });
});

describe("perSeries の穴あき配列", () => {
  it("穴は空の上書きとして読み、末尾の穴でも落ちない", () => {
    // eslint-disable-next-line no-sparse-arrays
    const t = parseChartType({ ...validRaw(), perSeries: [, { axis: "right" }, ,] });
    expect(t?.perSeries).toEqual([{}, { axis: "right" }]);
  });
});

describe("棒の幅: 線", () => {
  it("型とノートの設定の両方で barWidth: line を読める", () => {
    const t = parseChartType({ ...validRaw(), slots: [], perSeries: [{}, { type: "bar", barWidth: "line" }] })!;
    expect(t.perSeries).toEqual([{}, { type: "bar", barWidth: "line" }]);
    const cfg = parseChartBlockConfig(JSON.stringify({ series: [{ sourceBlockId: "t1", xColumn: "x", yColumn: "y", barWidth: "line" }] }));
    expect(cfg.series[0].barWidth).toBe("line");
  });
});

describe("当てはめ線と目印を型で書く", () => {
  const series = [
    { sourceBlockId: "t1", xColumn: "x", yColumn: "a" },
    { sourceBlockId: "t1", xColumn: "x", yColumn: "b" },
  ];

  it("seriesStyle.fit・perSeries の fit・config.marks を読む（不正な値は捨てる）", () => {
    const t = parseChartType({
      ...validRaw(),
      config: { marks: [{ kind: "y-line", value: "0", label: "zero" }, { kind: "bogus", value: "1" }] },
      seriesStyle: { fit: "linear" },
      perSeries: [{}, { fit: "cubic" }],
    })!;
    expect(t.seriesStyle.fit).toBe("linear");
    expect(t.perSeries).toBeUndefined();
    expect(t.config.marks).toEqual([{ kind: "y-line", value: "0", label: "zero" }]);
  });

  it("目印のある型を当てると目印を置き換え、目印の無い型は今の目印を残す", () => {
    const current = base({ series, marks: [{ kind: "x-line", value: "3", label: "mine" }] });
    const withMarks = parseChartType({ ...validRaw(), slots: [], config: { marks: [{ kind: "y-band", value: "1", to: "2" }] } })!;
    expect(applyChartType(current, withMarks, new Map()).marks).toEqual([{ kind: "y-band", value: "1", to: "2" }]);
    const without = parseChartType({ ...validRaw(), slots: [] })!;
    expect(applyChartType(current, without, new Map()).marks).toEqual([{ kind: "x-line", value: "3", label: "mine" }]);
    const clear = parseChartType({ ...validRaw(), slots: [], config: { marks: [] } })!;
    expect("marks" in applyChartType(current, clear, new Map())).toBe(false);
  });

  it("今の設定から型を作ると、当てはめ線と目印が往復する", () => {
    const cfg = base({
      series: [series[0], { ...series[1], fit: "linear" }],
      marks: [{ kind: "y-line", value: "10", label: "limit", axis: "right", panelIndex: 0 }],
    });
    const t = chartTypeFromConfig(cfg, { id: "round-trip", version: "1", name: { en: "R", ja: "R" } })!;
    expect(t.perSeries).toEqual([{}, { fit: "linear" }]);
    expect(t.config.marks).toEqual(cfg.marks);
    const back = applyChartType(base({ series }), t, new Map());
    expect(back.series[1].fit).toBe("linear");
    expect(back.series[0].fit).toBeUndefined();
    expect(back.marks).toEqual(cfg.marks);
    const again = parseChartType(JSON.parse(serializeChartType(t)))!;
    expect(again.config.marks).toEqual(cfg.marks);
  });
});
