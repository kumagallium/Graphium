import { describe, expect, it } from "vitest";
import { t } from "../../../i18n";
import { parseChartBlockConfig } from "../../../blocks/chart/chart-config";
import { applyEditChange, formatBlocksForAi, listBlocksForEdit } from "./edit-ops";
import { buildNewChart, validateNewChart } from "./chart-style";
import { buildNewBlock, newBlockLabelKey, parseNewBlock, serializeNewBlock, summarizeNewBlock } from "./new-block";

// 合成データ（分野の語を使わない）。値の 98765 が AI に出る行に、チャートの案内で増えないことも見る
const cell = (text: string) => [{ type: "text", text, styles: {} }];
const table = (id: string, headers: string[], rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: [headers, ...rows].map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
const para = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: cell(text), children: [] });
const doc = () => [
  para("p1", "intro"),
  table("t1", ["alpha", "beta", "gamma"], [["1", "98765", "3"]]),
  table("t2", ["delta", "epsilon"], [["4", "5"]]),
];
const s1 = { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" };
const s2 = { sourceBlockId: "t2", xColumn: "delta", yColumn: "epsilon" };
const built = (series: unknown, figureType?: unknown, blocks = doc()) => buildNewChart({ blocks, series, figureType });
const okConfig = (series: unknown, figureType?: unknown) => {
  const r = built(series, figureType);
  if (!r.ok) throw new Error(r.error);
  return r.config;
};
const change = (config: string, blockId = "t1") => ({
  op: "block" as const,
  blockId,
  before: "",
  after: serializeNewBlock({ type: "chart", props: { config } }),
});

describe("read_for_edit: 表にチャートの案内を出す", () => {
  it("表の行に、名前・列名と propose_new_chart の案内が付く（段落には付かない）", () => {
    const list = listBlocksForEdit(doc());
    expect(list[0].table).toBeUndefined();
    expect(list[1].table).toContain('columns: ["alpha", "beta", "gamma"]');
    const text = formatBlocksForAi(list);
    expect(text).toContain("propose_new_chart");
    expect(text).toContain('columns: ["delta", "epsilon"]');
  });
});

describe("buildNewChart（AI の入力の検証）", () => {
  it("表と列から、既定の見た目のチャートを作る", () => {
    const cfg = parseChartBlockConfig(okConfig([s1]));
    expect(cfg.series).toEqual([s1]);
    expect(cfg.chartType).toBe("line");
    expect(cfg.figureType).toBeUndefined();
  });

  it("別々の表の系列を持てる。図の型（枠の分割・系列ごとの上書き）も当たる", () => {
    const cfg = parseChartBlockConfig(
      okConfig([s1, s2], {
        config: { panels: { rows: 2, cols: 1, joinVertical: true }, xAxisName: "pos" },
        perSeries: [{}, { type: "bar", barWidth: "line" }],
      })
    );
    expect(cfg.series.map((s) => s.sourceBlockId)).toEqual(["t1", "t2"]);
    expect(cfg.series.map((s) => s.panelIndex)).toEqual([0, 1]);
    expect(cfg.series[1]).toMatchObject({ type: "bar", barWidth: "line" });
    expect(cfg.xAxisName).toBe("pos");
  });

  it("系列が無い・多すぎる・表でない・列が無い・許可外のキーを断る", () => {
    expect(built([]).ok).toBe(false);
    expect(built("x").ok).toBe(false);
    expect(built(Array.from({ length: 9 }, () => s1)).ok).toBe(false);
    expect(built([{ ...s1, sourceBlockId: "p1" }]).ok).toBe(false);
    expect(built([{ ...s1, sourceBlockId: "nope" }]).ok).toBe(false);
    expect(built([{ ...s1, sourceBlockId: "asset:abc" }]).ok).toBe(false);
    const wrongTable = built([{ ...s1, yColumn: "epsilon" }]);
    expect(wrongTable.ok).toBe(false);
    if (!wrongTable.ok) expect(wrongTable.error).toContain('"epsilon"');
    for (const extra of [{ label: "x" }, { color: "#f00" }, { axis: "right" }]) {
      expect(built([{ ...s1, ...extra }]).ok).toBe(false);
    }
    expect(built([s1], { config: { caption: "x" } }).ok).toBe(false);
    expect(built([s1], { perSeries: [{}, { axis: "right" }] }).ok).toBe(false);
  });

  it("AI に見せた形の列名（空白を詰めた・切った名前）でも、1 つに決まれば実際の列に直す", () => {
    const long = "z".repeat(80);
    const blocks = [table("t1", ["a  b", long, "c"], [["1", "2", "3"]])];
    const r = buildNewChart({ blocks, series: [{ sourceBlockId: "t1", xColumn: "a b", yColumn: `${"z".repeat(60)}…` }], figureType: undefined });
    expect(r.ok).toBe(true);
    if (r.ok) expect(parseChartBlockConfig(r.config).series[0]).toMatchObject({ xColumn: "a  b", yColumn: long });
  });

  it("列が多い表でも、エラー文の列名は上限まで", () => {
    const blocks = [table("t1", Array.from({ length: 300 }, (_, i) => `col${i}`), [])];
    const r = buildNewChart({ blocks, series: [{ sourceBlockId: "t1", xColumn: "col0", yColumn: "nope" }], figureType: undefined });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeLessThan(1500);
  });

  it("エラー文に表の値は出ない。キー名の改行も出ない", () => {
    const r = built([{ ...s1, "bad\n\nkey": 1 }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).not.toContain("\n");
      expect(r.error).not.toContain("98765");
    }
  });
});

describe("validateNewChart（保存された案の検証）", () => {
  const good = () => okConfig([s1, s2], { config: { yAxisDetail: { log: true } }, seriesStyle: { showSymbol: false } });

  it("作った設定はそのまま通る", () => {
    const cfg = good();
    expect(validateNewChart(cfg, doc())).toBe(cfg);
  });

  it("許可外の項目が紛れていれば通さないか、落として元の設定に戻す（紛れたまま通ることは無い）", () => {
    const clean = good();
    const sneaks: Array<(c: any) => void> = [
      (c) => (c.series[0].label = "renamed"),
      (c) => (c.series[0].color = "#ff0000"),
      (c) => (c.series[0].scale = 5),
      (c) => (c.series[0].panelIndex = 3),
      (c) => (c.caption = "injected"),
      (c) => (c.widthRatio = 0.5),
      (c) => (c.figureType = { id: "x", version: "1", name: "forged" }),
      (c) => (c.assetSources = [{ fileId: "f", name: "n", options: {} }]),
      (c) => (c.series[0].sourceBlockId = "asset:f"),
      (c) => (c.series[0].sourceBlockId = "p1"),
      (c) => (c.series[0].yColumn = "epsilon"),
      (c) => (c.series = []),
    ];
    for (const sneak of sneaks) {
      const forged = JSON.parse(good());
      sneak(forged);
      const out = validateNewChart(JSON.stringify(forged), doc());
      // 設定の読み取りが落とす項目（範囲外の枠・壊れた素材など）は、落ちた後の元の設定として通る
      if (out !== null) expect(out).toBe(clean);
    }
    // 少なくとも、読み取りで落ちない項目は必ず断る
    for (const sneak of [(c: any) => (c.series[0].label = "renamed"), (c: any) => (c.caption = "injected"), (c: any) => (c.series[0].yColumn = "epsilon")]) {
      const forged = JSON.parse(clean);
      sneak(forged);
      expect(validateNewChart(JSON.stringify(forged), doc())).toBeNull();
    }
    expect(validateNewChart("not json", doc())).toBeNull();
  });

  it("案の後に列が無くなっていれば通さない", () => {
    const blocks = doc();
    blocks[1] = table("t1", ["alpha", "renamed"], [["1", "2"]]);
    expect(validateNewChart(good(), blocks)).toBeNull();
  });
});

describe("ブロックを足す案を当てる（op: block）", () => {
  it("直前のブロックの後ろに、新しい ID のチャートが 1 つ入る。ほかのブロックは変わらない", () => {
    const blocks = doc();
    const r = applyEditChange(blocks, change(okConfig([s1])));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.blocks.map((b) => b.type)).toEqual(["paragraph", "table", "chart", "table"]);
    const chart = r.blocks[2];
    expect(chart.id).toBeTruthy();
    expect(["p1", "t1", "t2"]).not.toContain(chart.id);
    expect(Object.keys(chart.props)).toEqual(["config"]);
    expect(parseChartBlockConfig(chart.props.config).series).toEqual([s1]);
    expect([r.blocks[0], r.blocks[1], r.blocks[3]]).toEqual(blocks);
    expect(blocks).toHaveLength(3);
  });

  it("直前のブロックが無ければ missing。検証を通らない案・知らない種類・壊れた JSON は当てない", () => {
    const cfg = okConfig([s1]);
    expect(applyEditChange(doc(), change(cfg, "gone"))).toEqual({ ok: false, reason: "missing" });
    const forged = JSON.parse(cfg);
    forged.caption = "injected";
    expect(applyEditChange(doc(), change(JSON.stringify(forged)))).toEqual({ ok: false, reason: "not_rewritable" });
    for (const after of [
      JSON.stringify({ type: "image", props: { url: "https://example.com/x.png" } }),
      JSON.stringify({ type: "chart", props: { config: cfg, sourceBlockId: "t1" }, children: [para("x", "smuggled")] }),
      JSON.stringify({ type: "__proto__", props: {} }),
      JSON.stringify({ type: "chart" }),
      "not json",
      undefined,
    ]) {
      const r = applyEditChange(doc(), { op: "block", blockId: "t1", before: "", after });
      if (r.ok) {
        // 余分な props・children は捨てて、config だけのチャートになる
        const chart = r.blocks[2];
        expect(Object.keys(chart.props)).toEqual(["config"]);
        expect(chart.children).toEqual([]);
      } else {
        expect(r.reason).toBe("not_rewritable");
      }
    }
  });

  it("同じ案を 2 回当てても、チャートは 1 つ（2 回目は stale）", () => {
    const c = change(okConfig([s1]));
    const first = applyEditChange(doc(), c);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(applyEditChange(first.blocks, c)).toEqual({ ok: false, reason: "stale" });
  });

  it("置けるのは、使う表の直後か、本文が案のときと同じブロックの直後だけ", () => {
    const cfg = okConfig([s1]);
    // 使わない表（本文なし）の後ろ・本文が違う段落の後ろは当てない
    expect(applyEditChange(doc(), change(cfg, "t2"))).toEqual({ ok: false, reason: "stale" });
    expect(applyEditChange(doc(), { ...change(cfg, "p1"), before: "something else" })).toEqual({ ok: false, reason: "stale" });
    const r = applyEditChange(doc(), { ...change(cfg, "p1"), before: "intro" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.blocks.map((b) => b.type)).toEqual(["paragraph", "chart", "table", "table"]);
  });

  it("登録の無い種類は読めない（プロトタイプ上の名前も）", () => {
    expect(parseNewBlock(JSON.stringify({ type: "constructor", props: {} }))).toBeNull();
    expect(parseNewBlock(JSON.stringify({ type: "toString", props: {} }))).toBeNull();
    expect(buildNewBlock(JSON.stringify({ type: "paragraph", props: {} }), doc())).toBeNull();
  });
});

describe("カードの中身", () => {
  it("題と、系列ごとの列・既定から変える見た目が出る", () => {
    const after = change(okConfig([{ ...s1, errorColumn: "gamma" }, s2], { config: { xAxisDetail: { inverse: true } } })).after;
    expect(newBlockLabelKey(after)).toBe("editProposal.opNewChart");
    const summary = summarizeNewBlock(after, t)!;
    if (summary.kind !== "chart") throw new Error("chart summary expected");
    expect(summary.chart.series).toEqual([
      { label: t("editProposal.chartSeries", { n: "1" }), sourceBlockId: "t1", x: "alpha", y: "beta", error: "gamma" },
      { label: t("editProposal.chartSeries", { n: "2" }), sourceBlockId: "t2", x: "delta", y: "epsilon" },
    ]);
    expect(summary.chart.settings.some((l) => l.kind === "change" && l.label.includes(t("chart.axisInverse")))).toBe(true);
    expect(summarizeNewBlock("not json", t)).toBeNull();
  });
});
