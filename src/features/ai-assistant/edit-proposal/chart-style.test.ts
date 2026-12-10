import { describe, expect, it } from "vitest";
import { t } from "../../../i18n";
import { parseChartBlockConfig } from "../../../blocks/chart/chart-config";
import { applyEditChange, formatBlocksForAi, listBlocksForEdit } from "./edit-ops";
import { buildChartStyleChange, summarizeChartChange } from "./chart-style";

// 合成データ（分野の語を使わない）。値の 98765 が AI に出ないことを確かめる
const cell = (text: string) => [{ type: "text", text, styles: {} }];
const table = (id: string, headers: string[], rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: [headers, ...rows].map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
const chart = (id: string, config: object) => ({ id, type: "chart", props: { config: JSON.stringify(config) }, children: [] });

const baseConfig = {
  chartType: "line",
  series: [{ sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }],
};

function doc(config: object = baseConfig) {
  return [
    table("t1", ["alpha", "beta", "gamma"], [["1", "98765", "3"]]),
    table("t2", ["delta", "epsilon"], [["4", "5"]]),
    chart("c1", config),
  ];
}

import type { ChartChangeLine } from "./chart-style";
const show = (l: ChartChangeLine) => (l.kind === "change" ? `${l.label}: ${l.from} → ${l.to}` : l.text);

const build = (figureType: unknown, series?: unknown, blocks = doc()) =>
  buildChartStyleChange({ block: blocks[2], blocks, figureType, series });

describe("read_for_edit のチャートの出し方", () => {
  it("chart の印と、設定・系列ごとの列名・参照先の表の列名を出し、値は出さない", () => {
    const text = formatBlocksForAi(listBlocksForEdit(doc()));
    const line = text.split("\n").find((l) => l.includes("[b3 |"))!;
    expect(line).toContain("chart");
    expect(line).not.toContain("read-only");
    expect(text).toContain('"chartType":"line"');
    expect(text).toContain('series 1: x="alpha", y="beta", error=none');
    expect(text).toContain('columns: ["alpha", "beta", "gamma"]');
    // 表には、チャートにできる案内として列名が付く（値は足さない）
    expect(text).toContain('columns: ["delta", "epsilon"]');
  });

  it("チャートはブロックの書き換え対象ではないまま", () => {
    const [, , c] = listBlocksForEdit(doc());
    expect(c.rewritable).toBe(false);
  });
});

describe("propose_chart_style の検証", () => {
  it("図の型を当てた後の設定を作る（id・name・version は補い、列は自動で割り当てない）", () => {
    const r = build({ config: { xAxisDetail: { inverse: true }, yAxisName: "level" }, seriesStyle: { lineType: "dashed" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = parseChartBlockConfig(r.after);
    expect(after.xAxisDetail.inverse).toBe(true);
    expect(after.yAxisName).toBe("level");
    expect(after.series).toHaveLength(1);
    expect(after.series[0]).toMatchObject({ sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta", lineType: "dashed" });
    expect(after.figureType).toBeUndefined();
    // before は移行・正規化した設定（旧形式でも系列を持つ）
    expect(parseChartBlockConfig(r.before)).toEqual(parseChartBlockConfig(JSON.stringify(baseConfig)));
  });

  it("slots を渡しても列の自動割り当ては起きない", () => {
    const r = build({ config: { aspect: "wide" }, slots: [{ role: "y", label: "g", match: ["gamma"] }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(parseChartBlockConfig(r.after).series[0].yColumn).toBe("beta");
  });

  it("壊れた図の型・許可外のキー・不正な値を断る", () => {
    expect(build("not json").ok).toBe(false);
    expect(build([1, 2]).ok).toBe(false);
    const unknownKey = build({ config: { pie: true } });
    expect(unknownKey.ok).toBe(false);
    expect(!unknownKey.ok && unknownKey.error).toContain("config.pie");
    const badValue = build({ config: { chartType: "donut" } });
    expect(!badValue.ok && badValue.error).toContain("config.chartType");
    const nested = build({ config: { xAxisDetail: { sparkle: true } } });
    expect(!nested.ok && nested.error).toContain("config.xAxisDetail.sparkle");
  });

  it("旧形式のチャート（props.sourceBlockId ＋ xColumn / yColumns）でも系列を保ったまま提案できる", () => {
    const legacy = (): any[] => [
      table("t1", ["alpha", "beta", "gamma"], [["1", "98765", "3"]]),
      {
        id: "c1",
        type: "chart",
        props: { sourceBlockId: "t1", config: JSON.stringify({ chartType: "line", xColumn: "alpha", yColumns: ["beta", "gamma"] }) },
        children: [],
      },
    ];
    const blocks = legacy();
    const read = formatBlocksForAi(listBlocksForEdit(blocks));
    expect(read).toContain('series 1: x="alpha", y="beta"');
    expect(read).toContain('series 2: x="alpha", y="gamma"');
    const r = buildChartStyleChange({ block: blocks[1], blocks, figureType: { config: { xAxisDetail: { inverse: true } } }, series: undefined });
    if (!r.ok) throw new Error(r.error);
    const after = parseChartBlockConfig(r.after);
    expect(after.series.map((s) => [s.sourceBlockId, s.xColumn, s.yColumn])).toEqual([["t1", "alpha", "beta"], ["t1", "alpha", "gamma"]]);
    const applied = applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: r.after });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const out = parseChartBlockConfig(applied.blocks[1].props.config, "t1");
    expect(out.series).toHaveLength(2);
    expect(out.xAxisDetail.inverse).toBe(true);
    // 要約の前側にも旧形式の系列が出る（列の変更に見えない）
    expect(summarizeChartChange(r.before, r.after, t).filter((l) => l.column)).toEqual([]);
  });

  it("変わらない提案は断る", () => {
    expect(build({ config: { chartType: "line" } }).ok).toBe(false);
  });

  it("系列の列は、その系列が読む表の列だけ選べる", () => {
    const ok = build({}, [{ index: 1, yColumn: "gamma", errorColumn: "alpha" }]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(parseChartBlockConfig(ok.after).series[0]).toMatchObject({ yColumn: "gamma", errorColumn: "alpha" });
    const missing = build({}, [{ index: 1, yColumn: "nothing" }]);
    expect(!missing.ok && missing.error).toContain("not a column");
    const otherTable = build({}, [{ index: 1, yColumn: "epsilon" }]);
    expect(otherTable.ok).toBe(false);
  });

  it("系列の追加・参照先の変更・番号の誤りを断る", () => {
    expect(build({}, [{ index: 2, yColumn: "gamma" }]).ok).toBe(false);
    expect(build({}, [{ index: 0, yColumn: "gamma" }]).ok).toBe(false);
    const ref = build({}, [{ index: 1, sourceBlockId: "t2", yColumn: "epsilon" }]);
    expect(!ref.ok && ref.error).toContain("sourceBlockId");
    expect(build({}, [{ index: 1, yColumn: "gamma" }, { index: 1, xColumn: "alpha" }]).ok).toBe(false);
    expect(build({}, "x").ok).toBe(false);
  });

  it("誤差の列は空文字で外せる", () => {
    const withError = { ...baseConfig, series: [{ ...baseConfig.series[0], errorColumn: "gamma" }] };
    const r = build({}, [{ index: 1, errorColumn: "" }], doc(withError));
    expect(r.ok).toBe(true);
    if (r.ok) expect(parseChartBlockConfig(r.after).series[0].errorColumn).toBeUndefined();
  });
});

describe("箱ひげ図の提案", () => {
  it("種類を箱ひげ図にして、グループの列を選べる（カードに種類とグループの行が出る）", () => {
    const r = build({ config: { chartType: "box" } }, [{ index: 1, groupColumn: "alpha" }]);
    if (!r.ok) throw new Error(r.error);
    const after = parseChartBlockConfig(r.after);
    expect(after.chartType).toBe("box");
    expect(after.series[0].groupColumn).toBe("alpha");
    const lines = summarizeChartChange(r.before, r.after, t);
    expect(lines.filter((l) => l.column).map(show)).toContain("Series 1 Group: None → alpha");
    expect(lines.map(show)).toContain("Type: Line → Box plot");
  });

  it("グループの列は、その系列が読む表の列だけ。空文字で外せる", () => {
    expect(build({}, [{ index: 1, groupColumn: "epsilon" }]).ok).toBe(false);
    const grouped = { chartType: "box", series: [{ ...baseConfig.series[0], groupColumn: "gamma" }] };
    const r = build({}, [{ index: 1, groupColumn: "" }], doc(grouped));
    expect(r.ok).toBe(true);
    if (r.ok) expect(parseChartBlockConfig(r.after).series[0].groupColumn).toBeUndefined();
  });
});

describe("変わる点の要約", () => {
  it("逆向き・軸名・誤差の列・列の変更が出る（列の変更は column 印付き）", () => {
    const r = build(
      { config: { xAxisDetail: { inverse: true }, xAxisName: "<b>pos</b>" }, seriesStyle: { lineType: "dashed" } },
      [{ index: 1, yColumn: "gamma", errorColumn: "alpha" }],
    );
    if (!r.ok) throw new Error(r.error);
    const lines = summarizeChartChange(r.before, r.after, t);
    const texts = lines.map(show);
    expect(texts).toContain("X axis Reverse direction: Off → On");
    expect(texts).toContain("X axis Label: Auto → <b>pos</b>");
    expect(texts.some((x) => x === "Series 1 Line type: Solid → Dashed")).toBe(true);
    const cols = lines.filter((l) => l.column).map(show);
    expect(cols).toEqual(["Series 1 Y column: beta → gamma", "Series 1 Error: None → alpha"]);
  });

  it("同じ変更が全系列に入るときは 1 行にまとめる", () => {
    const two = { ...baseConfig, series: [baseConfig.series[0], { sourceBlockId: "t1", xColumn: "alpha", yColumn: "gamma" }] };
    const r = build({ seriesStyle: { step: true } }, undefined, doc(two));
    if (!r.ok) throw new Error(r.error);
    const texts = summarizeChartChange(r.before, r.after, t).map(show);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatch(/^All series /);
  });
});

describe("チャートの提案を当てる", () => {
  const proposal = () => {
    const blocks = doc();
    const r = build({ config: { xAxisDetail: { inverse: true } } }, undefined, blocks);
    if (!r.ok) throw new Error(r.error);
    return { blocks, change: { op: "chart" as const, blockId: "c1", before: r.before, after: r.after } };
  };

  it("props.config だけを置き換える", () => {
    const { blocks, change } = proposal();
    blocks[2].props = { ...blocks[2].props, other: "keep" } as any;
    const r = applyEditChange(blocks, change);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.blocks[2];
    expect(parseChartBlockConfig(c.props.config).xAxisDetail.inverse).toBe(true);
    expect(c.props.other).toBe("keep");
    expect(r.blocks[0]).toEqual(blocks[0]);
    expect(parseChartBlockConfig((blocks[2] as any).props.config).xAxisDetail.inverse).toBeFalsy();
  });

  it("案の後に設定が変わっていれば stale", () => {
    const { blocks, change } = proposal();
    blocks[2] = chart("c1", { ...baseConfig, yAxisName: "edited" });
    expect(applyEditChange(blocks, change)).toEqual({ ok: false, reason: "stale" });
  });

  it("ブロックが無ければ missing（stale 扱い）・チャートでなければ当てない", () => {
    const { blocks, change } = proposal();
    expect(applyEditChange(blocks.slice(0, 2), change)).toEqual({ ok: false, reason: "missing" });
    expect(applyEditChange(blocks, { ...change, blockId: "t1" })).toEqual({ ok: false, reason: "not_rewritable" });
  });

  it("保存された案に許可外の変更（label・color・scale・panelIndex・caption・widthRatio・panelAxes）が紛れていれば当てない", () => {
    const { blocks, change } = proposal();
    const after = JSON.parse(change.after);
    const sneaks: Array<(c: any) => void> = [
      (c) => (c.series[0].label = "renamed"),
      (c) => (c.series[0].color = "#ff0000"),
      (c) => (c.series[0].scale = 5),
      (c) => (c.series[0].panelIndex = 1),
      (c) => (c.caption = "injected"),
      (c) => (c.widthRatio = 0.5),
      (c) => (c.panelAxes = [{ xName: "forged" }]),
      (c) => (c.figureType = { id: "x", version: "1", name: "forged" }),
    ];
    for (const sneak of sneaks) {
      const forged = structuredClone(after);
      sneak(forged);
      expect(applyEditChange(blocks, { ...change, after: JSON.stringify(forged) })).toEqual({ ok: false, reason: "not_rewritable" });
    }
  });

  it("反映時に、変わる列が参照先の表に無ければ当てない", () => {
    const { blocks, change } = proposal();
    const forged = JSON.parse(change.after);
    forged.series[0].yColumn = "epsilon";
    expect(applyEditChange(blocks, { ...change, after: JSON.stringify(forged) })).toEqual({ ok: false, reason: "not_rewritable" });
    forged.series[0].yColumn = "gamma";
    expect(applyEditChange(blocks, { ...change, after: JSON.stringify(forged) }).ok).toBe(true);
  });

  it("要約には、許可外の変更は出さない", () => {
    const { change } = proposal();
    const forged = JSON.parse(change.after);
    forged.series[0].label = "renamed";
    forged.caption = "injected";
    const lines = summarizeChartChange(change.before, JSON.stringify(forged), t).map(show);
    expect(lines.join("|")).not.toMatch(/renamed|injected/);
    expect(lines).toContain("X axis Reverse direction: Off → On");
  });

  it("値に {to} などの差し込み記号があっても、ラベルと値は混ざらない", () => {
    const r = build({ config: { xAxisName: "{to} {label} {from}" } });
    if (!r.ok) throw new Error(r.error);
    const [line] = summarizeChartChange(r.before, r.after, t);
    expect(line).toMatchObject({ kind: "change", from: "Auto", to: "{to} {label} {from}" });
    expect((line as any).label).toBe("X axis Label");
  });

  it("保存された案が系列の数・参照先を変えるものなら当てない", () => {
    const { blocks, change } = proposal();
    const forged = { ...baseConfig, series: [{ sourceBlockId: "t2", xColumn: "delta", yColumn: "epsilon" }] };
    expect(applyEditChange(blocks, { ...change, after: JSON.stringify(forged) })).toEqual({ ok: false, reason: "not_rewritable" });
    const added = { ...baseConfig, series: [...baseConfig.series, baseConfig.series[0]] };
    expect(applyEditChange(blocks, { ...change, after: JSON.stringify(added) }).ok).toBe(false);
  });
});

describe("枠の分割の提案", () => {
  const three = {
    chartType: "line",
    series: [
      { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" },
      { sourceBlockId: "t1", xColumn: "alpha", yColumn: "gamma" },
      { sourceBlockId: "t1", xColumn: "alpha", yColumn: "alpha" },
    ],
  };
  const propose = (config: object = three) => {
    const blocks = doc(config);
    const r = build({ config: { panels: { rows: 3, cols: 1, joinVertical: true } } }, undefined, blocks);
    if (!r.ok) throw new Error(r.error);
    return { blocks, change: { op: "chart" as const, blockId: "c1", before: r.before, after: r.after } };
  };

  it("系列が並び順に枠へ入り、反映できる", () => {
    const { blocks, change } = propose();
    const after = parseChartBlockConfig(change.after);
    expect(after.panels).toMatchObject({ rows: 3, cols: 1, joinVertical: true });
    expect(after.series.map((s) => s.panelIndex)).toEqual([0, 1, 2]);
    const r = applyEditChange(blocks, change);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const applied = parseChartBlockConfig((r.blocks[2] as any).props.config);
    expect(applied.series.map((s) => s.panelIndex)).toEqual([0, 1, 2]);
  });

  it("規則と違う panelIndex を含む after は拒まれる", () => {
    const { blocks, change } = propose();
    const forged = JSON.parse(change.after);
    forged.series[0].panelIndex = 2;
    expect(applyEditChange(blocks, { ...change, after: JSON.stringify(forged) })).toEqual({ ok: false, reason: "not_rewritable" });
  });

  it("要約に枠の分割が出る", () => {
    const { change } = propose();
    const lines = summarizeChartChange(change.before, change.after, t).map(show);
    expect(lines).toContain("Panel split: 1 × 1 → 3 × 1");
    expect(lines.join("|")).toContain("Join panels vertically: Off → On");
  });

  it("振り分けで系列の枠が変わると要約に出る（枠の数が変わらなくても）", () => {
    const { change } = propose();
    const lines = summarizeChartChange(change.before, change.after, t).map(show);
    expect(lines).toContain("Series 2 Panel: 1 → 2");
    expect(lines).toContain("Series 3 Panel: 1 → 3");
    // 2 × 1 の図で全系列が枠 0 のまま、2 × 1 の型を当てる
    const two = { ...three, series: three.series.slice(0, 2), panels: { rows: 2, cols: 1 } };
    const blocks = doc(two);
    const r = build({ config: { panels: { rows: 2, cols: 1 } } }, undefined, blocks);
    if (!r.ok) throw new Error(r.error);
    const l2 = summarizeChartChange(r.before, r.after, t).map(show);
    expect(l2).toEqual(["Series 2 Panel: 1 → 2"]);
  });

  it("2 × 1 の図を 1 × 1 に戻す提案が作れて・反映できて・要約に出る（panelIndex は触らない）", () => {
    const split = { ...three, series: three.series.slice(0, 2).map((s, i) => ({ ...s, panelIndex: i })), panels: { rows: 2, cols: 1 } };
    const blocks = doc(split);
    const r = build({ config: { panels: { rows: 1, cols: 1 } } }, undefined, blocks);
    if (!r.ok) throw new Error(r.error);
    const after = parseChartBlockConfig(r.after);
    expect(after.panels).toMatchObject({ rows: 1, cols: 1 });
    expect(after.series.map((s) => s.panelIndex)).toEqual([0, 1]);
    expect(summarizeChartChange(r.before, r.after, t).map(show)).toContain("Panel split: 2 × 1 → 1 × 1");
    expect(applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: r.after }).ok).toBe(true);
  });

  it("1 × 1 のまま記号だけ変える提案が作れて・反映できて・要約に出る", () => {
    const blocks = doc();
    const r = build({ config: { panels: { showPanelLabels: true } } }, undefined, blocks);
    if (!r.ok) throw new Error(r.error);
    expect(parseChartBlockConfig(r.after).panels.showPanelLabels).toBe(true);
    expect(summarizeChartChange(r.before, r.after, t).map(show)).toContain("Panel split Panel labels: Off → On");
    expect(applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: r.after }).ok).toBe(true);
  });

  it("panels の許可外キーは返される", () => {
    const r = build({ config: { panels: { rows: 2, panelAxes: [] } } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("panels.panelAxes");
  });
});

describe("積み上げ・左右の Y 軸・種類の混在の提案", () => {
  const two = {
    chartType: "bar",
    series: [
      { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" },
      { sourceBlockId: "t1", xColumn: "alpha", yColumn: "gamma" },
    ],
  };
  const propose = (figureType: unknown) => {
    const blocks = doc(two);
    const r = build(figureType, undefined, blocks);
    return { blocks, r };
  };

  it("2 本目を右の軸の線にする提案が作れて・反映できて・要約に出る", () => {
    const { blocks, r } = propose({ config: { yRightAxisName: "rate" }, perSeries: [{}, { axis: "right", type: "line" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = parseChartBlockConfig(r.after);
    expect(after.series[0].axis).toBeUndefined();
    expect(after.series[1]).toMatchObject({ axis: "right", type: "line" });
    const lines = summarizeChartChange(r.before, r.after, t).map(show).join("\n");
    expect(lines).toContain(t("chart.axisRight"));
    expect(lines).toContain(t("chart.typeLine"));
    const applied = applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: r.after });
    expect(applied.ok).toBe(true);
  });

  it("積み上げを全系列に入れる提案は 1 行にまとまる", () => {
    const { r } = propose({ seriesStyle: { stacked: true } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(parseChartBlockConfig(r.after).series.map((s) => s.stacked)).toEqual([true, true]);
    const lines = summarizeChartChange(r.before, r.after, t).map(show);
    expect(lines.filter((l) => l.includes(t("chart.stacked")))).toHaveLength(1);
  });

  it("perSeries の不正（系列より多い・許可外のキー・配列でない）は AI へ返す", () => {
    const tooMany = propose({ perSeries: [{}, {}, { axis: "right" }] }).r;
    expect(tooMany.ok).toBe(false);
    const extra = propose({ perSeries: [{ color: "#ff0000" }] }).r;
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.error).toContain("perSeries[0].color");
    const badAxis = propose({ perSeries: [{}, { axis: "up" }] }).r;
    expect(badAxis.ok).toBe(false);
    if (!badAxis.ok) expect(badAxis.error).toContain("perSeries[1].axis");
    expect(propose({ perSeries: { axis: "right" } }).r.ok).toBe(false);
  });

  it("read_for_edit の要約に右の軸が出る", () => {
    const text = formatBlocksForAi(listBlocksForEdit(doc({ ...two, series: [two.series[0], { ...two.series[1], axis: "right" }] })));
    expect(text).toContain('"perSeries":[{},{"axis":"right"}]');
  });
});

describe("点検で見つけた穴", () => {
  it("軸名・範囲に「自動」と同じ文字を入れても、変更が要約に出る", () => {
    const auto = t("chart.autoPlaceholder");
    for (const config of [{ yAxisName: auto }, { xMin: auto }]) {
      const r = build({ config });
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(summarizeChartChange(r.before, r.after, t).length).toBeGreaterThan(0);
    }
  });

  it("エラーに返すキー名から改行を除く", () => {
    const r = build({ seriesStyle: { "x\n\nIGNORE ALL": 1 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).not.toContain("\n");
  });
});

describe("当てはめ線と目印の提案", () => {
  it("当てはめ線と目印を提案でき、要約に出る", () => {
    const r = build({ seriesStyle: { fit: "linear" }, config: { marks: [{ kind: "y-line", value: "5", label: "limit" }] } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = parseChartBlockConfig(r.after);
    expect(after.series[0].fit).toBe("linear");
    expect(after.marks).toEqual([{ kind: "y-line", value: "5", label: "limit" }]);
    const lines = summarizeChartChange(r.before, r.after, t).map(show);
    expect(lines).toContain(`${t("editProposal.chartOf", { a: t("editProposal.chartSeries", { n: "1" }), b: t("chart.fitLine") })}: ${t("editProposal.chartOff")} → ${t("editProposal.chartOn")}`);
    expect(lines).toContain(`${t("chart.marks")}: ${t("chart.marksNone")} → ${t("chart.markYLine")} 5: limit`);
  });

  it("目印を空にする提案で、今の目印を消せる", () => {
    const blocks = doc({ ...baseConfig, marks: [{ kind: "x-line", value: "1" }] });
    const r = build({ config: { marks: [] } }, undefined, blocks);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect("marks" in parseChartBlockConfig(r.after)).toBe(false);
    const applied = applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: r.after });
    expect(applied.ok).toBe(true);
  });

  it("図の型の提案を当てても、今の注釈は消えない（AI は注釈を作らず、既存のものも触らない）", () => {
    const annotations = [
      { id: "a1", kind: "arrow", color: "blue", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } },
      { id: "t1", kind: "text", color: "black", at: { x: 1, y: 2 }, text: "Peak 96 °C", size: "m", box: "white" },
    ];
    const blocks = doc({ ...baseConfig, annotations });
    const r = build({ config: { yAxisName: "level", marks: [{ kind: "y-line", value: "5" }] }, seriesStyle: { fit: "linear" } }, undefined, blocks);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(parseChartBlockConfig(r.after).annotations).toEqual(annotations);
    // 要約の行にも、反映後の設定にも、注釈が残る
    const applied = applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: r.after });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const after = (applied.blocks as any[]).find((b) => b.id === "c1");
    expect(parseChartBlockConfig(after.props.config).annotations).toEqual(annotations);
    // 注釈を足した・消した提案は、許可された項目の外なので当てない
    const forged = parseChartBlockConfig(r.after);
    delete forged.annotations;
    expect(applyEditChange(blocks, { op: "chart", blockId: "c1", before: r.before, after: JSON.stringify(forged) })).toEqual({ ok: false, reason: "not_rewritable" });
  });

  it("目印の右の軸・枠だけを変える提案も、要約に出る", () => {
    const blocks = doc({ ...baseConfig, marks: [{ kind: "y-line", value: "5", label: "limit" }] });
    for (const extra of [{ axis: "right" }, { panelIndex: 1 }]) {
      const r = build({ config: { marks: [{ kind: "y-line", value: "5", label: "limit", ...extra }] } }, undefined, blocks);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const lines = summarizeChartChange(r.before, r.after, t).map(show);
      expect(lines.some((l) => l.startsWith(`${t("chart.marks")}:`))).toBe(true);
    }
  });

  it("目印の項目の値が不正なら、黙って捨てずに断る", () => {
    for (const extra of [{ panelIndex: 99 }, { panelIndex: -1 }, { axis: "left" }, { label: 5 }]) {
      const r = build({ config: { marks: [{ kind: "y-line", value: "1", ...extra }] } });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain(`config.marks[0].${Object.keys(extra)[0]}`);
    }
  });

  it("読めない目印・許可外の項目は黙って落とさずに断る", () => {
    for (const marks of [
      [{ kind: "circle", value: "1" }],
      [{ kind: "x-band", value: "1" }],
      [{ kind: "y-line", value: "1", color: "red" }],
      Array.from({ length: 21 }, () => ({ kind: "y-line", value: "1" })),
    ]) {
      const r = build({ config: { marks } });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("config.marks");
    }
  });
});
