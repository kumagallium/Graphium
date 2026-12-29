import { describe, expect, it } from "vitest";
import * as echarts from "echarts";
import {
  ANNOTATION_PX_MARGIN,
  ANNOTATION_SERIES_ID_PREFIX,
  clampToPanel,
  annotationGraphic,
  annotationSeries,
  annotationsToItems,
  axisValueToCategoryCoord,
  categoryIndexOf,
  categoryValueToPx,
  collectSnapCandidates,
  coordToAxisValue,
  createProjection,
  itemsToAnnotations,
  nearestCandidate,
  CHART_ANNOTATION_CAT_MAX,
  parseChartAnnotations,
  pxToCategoryValue,
  snapArrowTips,
  withAlpha,
  type AnnotationPanel,
  type ChartAnnotation,
  type ConvertChart,
} from "./chart-annotations";
import { parseChartBlockConfig, serializeChartBlockConfig, DEFAULT_CHART_CONFIG } from "./chart-config";
import { MAX_ANNOTATIONS } from "../../features/image-annotations/geometry";

const arrow = {
  id: "a1",
  kind: "arrow",
  color: "blue",
  from: { x: 10, y: 20 },
  to: { x: { cat: "mon", off: 0.25 }, y: 30 },
  head: "both",
  weight: "bold",
  dash: "dashed",
};

describe("parseChartAnnotations（読み込みの関所）", () => {
  it("配列でなければ空・形の違う要素は捨てる", () => {
    expect(parseChartAnnotations(undefined)).toEqual([]);
    expect(parseChartAnnotations({})).toEqual([]);
    expect(parseChartAnnotations([null, 1, "x", [], { kind: "circle" }, { kind: "text" }])).toEqual([]);
  });

  it("矢印・文字・四角・円を読み、保存の形は往復で変わらない", () => {
    const raw = [
      arrow,
      { id: "t1", kind: "text", color: "black", at: { x: 5, y: 6 }, text: "Peak 96 °C", size: "l", box: "white", panelIndex: 2 },
      { id: "r1", kind: "rect", color: "green", from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, fill: "tint" },
      { id: "e1", kind: "ellipse", color: "orange", from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, dash: "dashed" },
    ];
    const once = parseChartAnnotations(raw);
    expect(once).toHaveLength(4);
    expect(once[0]).toEqual(arrow);
    expect(once[1]).toMatchObject({ kind: "text", panelIndex: 2, box: "white", size: "l" });
    expect(parseChartAnnotations(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("許可リスト外の色は既定（朱）・太さ・頭・破線・塗り・箱・大きさは項目ごと落とす", () => {
    const [a, t, r] = parseChartAnnotations([
      { ...arrow, color: "pink", head: "wide", weight: "huge", dash: "dotted" },
      { id: "t", kind: "text", color: "black", at: { x: 1, y: 1 }, text: "x", size: "xl", box: "red" },
      { id: "r", kind: "rect", color: "black", from: { x: 1, y: 1 }, to: { x: 2, y: 2 }, fill: "gradient" },
    ]);
    expect(a).toMatchObject({ color: "vermillion" });
    for (const k of ["head", "weight", "dash"]) expect(k in a).toBe(false);
    expect(t).toMatchObject({ size: "m" });
    expect("box" in t).toBe(false);
    expect("fill" in r).toBe(false);
  });

  it("座標は有限の数だけ。項目の位置 off は -0.5〜0.5 に丸め、項目名は 200 字まで", () => {
    expect(parseChartAnnotations([{ ...arrow, from: { x: Infinity, y: 1 } }])).toEqual([]);
    expect(parseChartAnnotations([{ ...arrow, from: { x: 1, y: "2" } }])).toEqual([]);
    expect(parseChartAnnotations([{ ...arrow, to: { x: { cat: "", off: 0 }, y: 1 } }])).toEqual([]);
    expect(parseChartAnnotations([{ ...arrow, to: { x: { cat: "a", off: NaN }, y: 1 } }])).toEqual([]);
    const [a] = parseChartAnnotations([{ ...arrow, to: { x: { cat: "c".repeat(300), off: 9 }, y: 1 } }]);
    const to = (a as any).to.x;
    expect(to.cat).toHaveLength(200);
    expect(to.off).toBe(0.5);
    const [b] = parseChartAnnotations([{ ...arrow, to: { x: { cat: "c", off: -9 }, y: 1 } }]);
    expect((b as any).to.x.off).toBe(-0.5);
  });

  it("文字は 500 字・20 行まで。空白だけの文字は捨てる", () => {
    const [t] = parseChartAnnotations([
      { id: "t", kind: "text", color: "black", at: { x: 1, y: 1 }, text: "あ\n".repeat(40) + "x".repeat(900) },
    ]);
    const text = (t as any).text as string;
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text.split("\n").length).toBeLessThanOrEqual(20);
    expect(parseChartAnnotations([{ id: "t", kind: "text", color: "black", at: { x: 1, y: 1 }, text: " \n " }])).toEqual([]);
  });

  it("枠の番号は 1〜15 だけ持つ（0・負・小数・範囲外は省略 = 0 番の枠）", () => {
    const pi = (v: unknown) => (parseChartAnnotations([{ ...arrow, panelIndex: v }])[0] as any).panelIndex;
    expect(pi(3)).toBe(3);
    expect(pi(2.9)).toBe(2);
    for (const v of [0, -1, 16, NaN, "1"]) expect(pi(v)).toBeUndefined();
  });

  it("id: 無い・重なるものには並び順から決まる id を振る（開くたびに変わらない）", () => {
    const raw = [
      { ...arrow, id: undefined },
      { ...arrow, id: "dup" },
      { ...arrow, id: "dup" },
      { ...arrow, id: "x".repeat(101) },
    ];
    const ids = parseChartAnnotations(raw).map((a) => a.id);
    expect(ids).toEqual(["ann-r0", "dup", "ann-r2", "ann-r3"]);
    expect(parseChartAnnotations(raw).map((a) => a.id)).toEqual(ids);
  });

  it("__proto__ や prototype 汚染の形でも落ちない・上限 200 件", () => {
    const evil = JSON.parse('{"__proto__":{"kind":"arrow"},"kind":"arrow","from":{"__proto__":{"x":1},"y":1},"to":{"x":1,"y":2}}');
    expect(() => parseChartAnnotations([evil, { kind: "arrow", constructor: 1 }])).not.toThrow();
    expect(parseChartAnnotations([evil])).toEqual([]);
    const many = Array.from({ length: 300 }, (_, i) => ({ ...arrow, id: `a${i}` }));
    expect(parseChartAnnotations(many)).toHaveLength(MAX_ANNOTATIONS);
    // 巨大・疎な配列でも固まらない
    expect(() => parseChartAnnotations(new Array(1e6))).not.toThrow();
  });
});

describe("parseChartBlockConfig と注釈", () => {
  const base = { chartType: "line", series: [{ sourceBlockId: "t", xColumn: "a", yColumn: "b" }] };

  it("注釈が無いノートはキーを持たない（保存の形を変えない）", () => {
    const c = parseChartBlockConfig(JSON.stringify(base));
    expect("annotations" in c).toBe(false);
    expect(serializeChartBlockConfig(c)).not.toContain("annotations");
    expect("annotations" in parseChartBlockConfig(JSON.stringify({ ...base, annotations: [] }))).toBe(false);
  });

  it("注釈は読み書きの往復で残り、知らないキーは落ちる", () => {
    const raw = JSON.stringify({ ...base, annotations: [{ ...arrow, extra: "x" }] });
    const c = parseChartBlockConfig(raw);
    expect(c.annotations).toEqual([arrow]);
    const again = parseChartBlockConfig(serializeChartBlockConfig(c));
    expect(again.annotations).toEqual([arrow]);
    expect(serializeChartBlockConfig(again)).toBe(serializeChartBlockConfig(c));
    expect(DEFAULT_CHART_CONFIG.annotations).toBeUndefined();
  });
});

describe("軸上の位置", () => {
  const cats = ["mon", "tue", "wed"];
  it("項目名から index を引く", () => {
    expect(categoryIndexOf(cats, "tue")).toBe(1);
    expect(categoryIndexOf(cats, "sun")).toBe(-1);
  });

  it("数値の軸は数値のまま、項目の軸は index + off。名前が無い・種類が合わない位置は null", () => {
    expect(coordToAxisValue(3.5, null)).toBe(3.5);
    expect(coordToAxisValue({ cat: "a", off: 0 }, null)).toBeNull();
    expect(coordToAxisValue({ cat: "tue", off: 0.25 }, cats)).toBe(1.25);
    expect(coordToAxisValue({ cat: "sun", off: 0 }, cats)).toBeNull();
    expect(coordToAxisValue(1, cats)).toBeNull();
    expect(coordToAxisValue(NaN, null)).toBeNull();
  });

  it("項目の軸の値から最も近い項目と帯の中の位置に戻す（範囲外は端の帯の縁）", () => {
    expect(axisValueToCategoryCoord(1.25, cats)).toEqual({ cat: "tue", off: 0.25 });
    const r = axisValueToCategoryCoord(1.7, cats)!;
    expect(r.cat).toBe("wed");
    expect(r.off).toBeCloseTo(-0.3);
    expect(axisValueToCategoryCoord(-3, cats)).toEqual({ cat: "mon", off: -0.5 });
    expect(axisValueToCategoryCoord(99, cats)).toEqual({ cat: "wed", off: 0.5 });
    expect(axisValueToCategoryCoord(1, [])).toBeNull();
    expect(axisValueToCategoryCoord(NaN, cats)).toBeNull();
  });

  it("項目の軸の値の画面上の位置は、両端の項目の中央から線形に補う（反転・1 項目だけの軸も）", () => {
    expect(categoryValueToPx(1.25, 3, 100, 300, 300)).toBeCloseTo(225);
    expect(categoryValueToPx(1.25, 3, 300, 100, 300)).toBeCloseTo(175);
    expect(categoryValueToPx(0.5, 1, 150, 150, 300)).toBeCloseTo(300);
    for (const v of [0, 0.3, 1.7, 2]) expect(pxToCategoryValue(categoryValueToPx(v, 3, 100, 300, 300), 3, 100, 300, 300)).toBeCloseTo(v);
  });

  it("画面の位置から項目の index（実数）を求める（反転・1 項目だけの軸も）", () => {
    expect(pxToCategoryValue(150, 3, 100, 300, 300)).toBeCloseTo(0.5);
    expect(pxToCategoryValue(100, 3, 300, 100, 300)).toBeCloseTo(2);
    expect(pxToCategoryValue(150, 1, 0, 0, 300)).toBeCloseTo(0.5);
    expect(pxToCategoryValue(5, 3, 7, 7, 300)).toBe(0);
  });
});

/** 線形の偽チャート: x 0〜10 → 50〜550px、y 0〜100 → 220〜20px、項目は帯の中央が 100px 刻み */
function fakeChart(opts: { categories?: string[] } = {}): { chart: ConvertChart; panel: AnnotationPanel } {
  const n = opts.categories?.length ?? 0;
  const gridW = 500;
  const catPx = (i: number) => 50 + ((i + 0.5) / Math.max(1, n)) * gridW;
  const chart: ConvertChart = {
    convertToPixel(finder, value) {
      const v = value as number | number[];
      if (Array.isArray(v)) {
        // 実際の ECharts は項目の軸の小数の位置を最も近い項目に丸める
        const x = n ? catPx(Math.round(v[0])) : 50 + (v[0] / 10) * gridW;
        return [x, 220 - (v[1] / 100) * 200];
      }
      return "xAxisIndex" in finder ? (n ? catPx(v) : 50 + (v / 10) * gridW) : 220 - (v / 100) * 200;
    },
    convertFromPixel(finder, value) {
      const v = value as number;
      return "xAxisIndex" in finder && !("yAxisIndex" in finder) ? ((v - 50) / gridW) * 10 : ((220 - v) / 200) * 100;
    },
  };
  return {
    chart,
    panel: {
      xAxisIndex: 0,
      yAxisIndex: 0,
      grid: { left: 50, top: 20, width: gridW, height: 200 },
      categories: opts.categories ?? null,
      xLog: false,
      yLog: false,
    },
  };
}

const A = (o: object) => parseChartAnnotations([o])[0] as ChartAnnotation;

describe("データ座標 ↔ 部品の比率", () => {
  it("注釈を枠に対する 0〜1 の比率にし、戻すと元のデータ座標になる", () => {
    const { chart, panel } = fakeChart();
    const proj = createProjection(chart, panel);
    const list = [
      A({ id: "ar", kind: "arrow", color: "blue", from: { x: 2, y: 20 }, to: { x: 6, y: 80 } }),
      A({ id: "tx", kind: "text", color: "black", at: { x: 5, y: 50 }, text: "peak", box: "white" }),
      A({ id: "rc", kind: "rect", color: "green", from: { x: 2, y: 20 }, to: { x: 4, y: 60 }, fill: "tint" }),
    ];
    const { items, hidden } = annotationsToItems(list, 0, proj, panel.grid);
    expect(hidden).toEqual([]);
    expect(items[0]).toMatchObject({ kind: "arrow", x1: 0.2, y1: 0.8, x2: 0.6, y2: 0.2 });
    expect(items[1]).toMatchObject({ kind: "text", x: 0.5, y: 0.5, box: "white" });
    expect(items[2]).toMatchObject({ kind: "rect", x: 0.2, y: 0.4, w: 0.2, h: 0.4, fill: "tint" });
    // 動かさなければ前のデータ座標をそのまま使う
    expect(itemsToAnnotations(items, 0, list, proj, panel.grid)).toEqual(list);
    // 矢印の先を動かすと、先だけがデータ座標で動く
    const moved = items.map((it) => (it.kind === "arrow" ? { ...it, x2: 0.8, y2: 0.1 } : it));
    const out = itemsToAnnotations(moved, 0, list, proj, panel.grid);
    expect(out[0]).toMatchObject({ from: { x: 2, y: 20 } });
    expect((out[0] as any).to.x).toBeCloseTo(8);
    expect((out[0] as any).to.y).toBeCloseTo(90);
  });

  it("項目の軸: 項目名と帯の中の位置で往復する", () => {
    const { chart, panel } = fakeChart({ categories: ["mon", "tue", "wed", "thu", "fri"] });
    const proj = createProjection(chart, panel);
    const a = A({ id: "c", kind: "text", color: "black", at: { x: { cat: "tue", off: 0.25 }, y: 50 }, text: "t" });
    const px = proj.toPx((a as any).at)!;
    expect(px.x).toBeCloseTo(50 + (1.75 / 5) * 500);
    const back = proj.fromPx(px.x, px.y)!;
    expect((back.x as any).cat).toBe("tue");
    expect((back.x as any).off).toBeCloseTo(0.25);
    // 項目名が見つからない注釈は描けない
    expect(proj.toPx({ x: { cat: "sun", off: 0 }, y: 1 })).toBeNull();
    // 数値の位置は項目の軸では読めない
    expect(proj.toPx({ x: 2, y: 1 })).toBeNull();
  });

  it("描けない注釈（項目名なし・枠の外）は hidden に分け、保存では消さない", () => {
    const { chart, panel } = fakeChart({ categories: ["mon", "tue"] });
    const proj = createProjection(chart, panel);
    const gone = A({ id: "g", kind: "text", color: "black", at: { x: { cat: "sun", off: 0 }, y: 5 }, text: "x" });
    const other = A({ id: "o", kind: "text", color: "black", at: { x: { cat: "mon", off: 0 }, y: 5 }, text: "y", panelIndex: 1 });
    const vis = A({ id: "v", kind: "text", color: "black", at: { x: { cat: "mon", off: 0 }, y: 50 }, text: "z" });
    const outside = A({ id: "out", kind: "text", color: "black", at: { x: { cat: "mon", off: 0 }, y: 500 }, text: "w" });
    const list = [gone, other, vis, outside];
    const { items, hidden } = annotationsToItems(list, 0, proj, panel.grid);
    expect(items.map((i) => i.id)).toEqual(["v"]);
    expect(hidden.map((a) => a.id).sort()).toEqual(["g", "out"]);
    // 見えている注釈を消しても、ほかの枠・描けないものは残る
    const saved = itemsToAnnotations([], 0, list, proj, panel.grid);
    expect(saved.map((a) => a.id).sort()).toEqual(["g", "o", "out"]);
    // 新しく足すと、この枠の番号で入る（0 番は省略）
    const added = itemsToAnnotations([...items, { id: "n", kind: "text", color: "blue", x: 0.1, y: 0.1, text: "new", size: "m" }], 1, list, proj, panel.grid);
    expect(added.find((a) => a.id === "n")).toMatchObject({ panelIndex: 1 });
  });

  it("対数軸で 0 以下の位置は描けない", () => {
    const { chart, panel } = fakeChart();
    const proj = createProjection(chart, { ...panel, yLog: true });
    expect(proj.toPx({ x: 1, y: 0 })).toBeNull();
    expect(proj.toPx({ x: 1, y: -3 })).toBeNull();
    expect(proj.toPx({ x: 1, y: 3 })).not.toBeNull();
    const projX = createProjection(chart, { ...panel, xLog: true });
    expect(projX.toPx({ x: 0, y: 3 })).toBeNull();
  });
});

describe("矢印の先の吸い付き", () => {
  const { chart, panel } = fakeChart();
  const proj = createProjection(chart, panel);
  const series = [
    { type: "line", data: [[1, 10], [5, 96], [9, 40]] },
    { type: "line", yAxisIndex: 1, data: [[5, 50]] },
    { type: "bar", stack: "s", data: [[5, 70]] },
    { type: "custom", id: `${ANNOTATION_SERIES_ID_PREFIX}0`, data: [[null]] },
    { type: "scatter", data: [{ value: [3, 60] }, [4, null], [NaN, 1]] },
  ];

  it("集める点は、その枠の左の軸の折れ線・散布図・棒（積み上げ・右の軸・飾りは除く）", () => {
    const c = collectSnapCandidates(series, panel, proj);
    expect(c.map((x) => x.point)).toEqual([
      { x: 1, y: 10 },
      { x: 5, y: 96 },
      { x: 9, y: 40 },
      { x: 3, y: 60 },
    ]);
  });

  it("12px 以内の最も近い点にだけ吸い付く", () => {
    const c = collectSnapCandidates(series, panel, proj);
    const peak = proj.toPx({ x: 5, y: 96 })!;
    expect(nearestCandidate(peak.x + 8, peak.y - 5, c)?.point).toEqual({ x: 5, y: 96 });
    expect(nearestCandidate(peak.x + 13, peak.y, c)).toBeNull();
  });

  it("新しい矢印と先だけを動かした矢印は吸い付き、矢印ごと動かしたものは吸い付かない", () => {
    const snap = () => ({ x: 5, y: 96 });
    const prev = [A({ id: "a", kind: "arrow", color: "blue", from: { x: 1, y: 1 }, to: { x: 4, y: 90 } })];
    const tipMoved = [{ ...prev[0], to: { x: 5.1, y: 95 } }] as ChartAnnotation[];
    expect((snapArrowTips(tipMoved, prev, snap)[0] as any).to).toEqual({ x: 5, y: 96 });
    const whole = [{ ...prev[0], from: { x: 2, y: 2 }, to: { x: 5.1, y: 95 } }] as ChartAnnotation[];
    expect((snapArrowTips(whole, prev, snap)[0] as any).to).toEqual({ x: 5.1, y: 95 });
    const fresh = [A({ id: "n", kind: "arrow", color: "blue", from: { x: 1, y: 1 }, to: { x: 5.1, y: 95 } })];
    const out = snapArrowTips(fresh, prev, snap)[0] as any;
    expect(out.to).toEqual({ x: 5, y: 96 });
    expect(out.from).toEqual({ x: 1, y: 1 });
    // 動かしていない矢印・矢印以外には何もしない
    expect(snapArrowTips(prev, prev, snap)[0]).toBe(prev[0]);
  });
});

describe("狭い図の文字の注釈", () => {
  const toPx = () => ({ x: 90, y: 10 });
  const text = (t: string) => ({ id: "t", kind: "text", color: "blue", size: "m", at: { x: 1, y: 1 }, text: t }) as ChartAnnotation;

  it("右へはみ出す文字は枠の中へ寄せる", () => {
    const g: any = annotationGraphic(text("不純物 MgO"), toPx, 100, "s", { x: 0, width: 100 });
    expect(g.x).toBeLessThan(90);
    expect(g.x).toBeGreaterThanOrEqual(0);
    expect(g.style.width).toBeUndefined();
  });

  it("枠より長い文字は折り返す", () => {
    const g: any = annotationGraphic(text("とても長い注釈の文字をここに書いたとき"), toPx, 100, "s", { x: 0, width: 100 });
    expect(g.style.overflow).toBe("breakAll");
    expect(g.x).toBeLessThanOrEqual(4);
  });

  it("枠を渡さなければ位置は変えない", () => {
    expect((annotationGraphic(text("不純物 MgO"), toPx, 100, "s") as any).x).toBe(90);
  });
});

describe("表示（graphic と custom series）", () => {
  const toPx = (p: { x: unknown; y: number }) => ({ x: (p.x as number) * 10, y: p.y * 10 });

  it("矢印は線と頭（画像の注釈と同じ式）、破線は線の太さに比例する", () => {
    const a = A({ id: "a", kind: "arrow", color: "vermillion", from: { x: 0, y: 0 }, to: { x: 30, y: 0 }, dash: "dashed", head: "both" });
    const g: any = annotationGraphic(a, toPx, 600, "sans-serif");
    expect(g.type).toBe("group");
    const [line, ...heads] = g.children;
    expect(line.type).toBe("line");
    expect(line.style.stroke).toBe("#D55E00");
    expect(line.style.lineWidth).toBeCloseTo(1.5); // 600 * 0.0025
    expect(line.style.lineDash).toEqual([line.style.lineWidth * 4, line.style.lineWidth * 3]);
    expect(heads).toHaveLength(2);
    expect(heads[0].shape.points).toHaveLength(4);
  });

  it("文字: 箱があれば背景と余白、箱と同じ色の文字は反対の色。大きさは枠の幅から", () => {
    const a = A({ id: "t", kind: "text", color: "white", at: { x: 10, y: 10 }, text: "Peak 96 °C", box: "white", size: "m" });
    const g: any = annotationGraphic(a, toPx, 500, "serif");
    expect(g.type).toBe("text");
    expect(g.style.backgroundColor).toBe("#FFFFFF");
    expect(g.style.fill).toBe("#000000");
    expect(g.style.fontSize).toBeCloseTo(15); // 500 * 0.03
    expect(g.style.fontFamily).toBe("serif");
    // 余白ぶん左上にずれて、文字は (100, 100) に来る
    expect(g.x).toBeCloseTo(100 - 15 * 0.3);
    expect(g.y).toBeCloseTo(100 - 15 * 0.12);
    const plain: any = annotationGraphic(A({ id: "p", kind: "text", color: "blue", at: { x: 1, y: 1 }, text: "x" }), toPx, 500, "serif");
    expect(plain.style.backgroundColor).toBeUndefined();
    expect(plain.x).toBe(10);
  });

  it("四角・円: 薄い塗りは透かし、塗りつぶしは枠と同じ色、塗りなしは none。対角はどちら向きでも同じ", () => {
    const rect = (fill?: string, from = { x: 1, y: 2 }, to = { x: 4, y: 8 }) =>
      annotationGraphic(A({ id: "r", kind: "rect", color: "blue", from, to, ...(fill ? { fill } : {}) }), toPx, 600, "s") as any;
    expect(rect("tint").style.fill).toBe("rgba(0,114,178,0.2)");
    expect(rect("tint").style.stroke).toBe("#0072B2");
    expect(rect("solid").style.fill).toBe("#0072B2");
    expect(rect().style.fill).toBe("none");
    expect(rect(undefined, { x: 4, y: 8 }, { x: 1, y: 2 }).shape).toEqual(rect().shape);
    expect(rect().shape).toEqual({ x: 10, y: 20, width: 30, height: 60 });
    const el: any = annotationGraphic(A({ id: "e", kind: "ellipse", color: "green", from: { x: 1, y: 2 }, to: { x: 5, y: 6 } }), toPx, 600, "s");
    expect(el.shape).toEqual({ cx: 30, cy: 40, rx: 20, ry: 20 });
  });

  it("描けない位置・長さ 0 の矢印は null", () => {
    const none = () => null;
    expect(annotationGraphic(A({ id: "a", kind: "arrow", color: "blue", from: { x: 1, y: 1 }, to: { x: 2, y: 2 } }), none, 600, "s")).toBeNull();
    expect(annotationGraphic(A({ id: "a", kind: "arrow", color: "blue", from: { x: 1, y: 1 }, to: { x: 1, y: 1 } }), toPx, 600, "s")).toBeNull();
  });

  it("withAlpha", () => {
    expect(withAlpha("#D55E00", 0.2)).toBe("rgba(213,94,0,0.2)");
    expect(withAlpha("red", 0.2)).toBe("red");
  });

  it("系列: id の接頭辞・凡例とツールチップに出ない・値を持たない（軸の自動範囲に寄与しない）", () => {
    const s = annotationSeries({
      panelIndex: 1,
      annotations: [A({ id: "a", kind: "arrow", color: "blue", from: { x: 1, y: 1 }, to: { x: 2, y: 2 } })],
      xAxisIndex: 1,
      yAxisIndex: 2,
      categories: null,
      xLog: false,
      yLog: false,
      fontFamily: "sans-serif",
    });
    expect(s.id).toBe(`${ANNOTATION_SERIES_ID_PREFIX}1`);
    expect(s.type).toBe("custom");
    expect(s.silent).toBe(true);
    expect(s.tooltip.show).toBe(false);
    expect([s.xAxisIndex, s.yAxisIndex]).toEqual([1, 2]);
    expect(s.data).toEqual([[null]]);
  });
});

describe("ECharts に載せたとき（SSR）", () => {
  const annotations = [
    A({ id: "a", kind: "arrow", color: "vermillion", from: { x: 1, y: 5 }, to: { x: 3, y: 90 } }),
    A({ id: "b", kind: "text", color: "blue", at: { x: 2, y: 50 }, text: "Peak 96 °C", box: "white" }),
    A({ id: "c", kind: "rect", color: "green", from: { x: 1, y: 20 }, to: { x: 2, y: 40 }, fill: "tint" }),
  ];
  const render = (withAnnotations: boolean) => {
    const chart = echarts.init(null as unknown as HTMLElement, undefined, { renderer: "svg", ssr: true, width: 600, height: 300 });
    chart.setOption({
      animation: false,
      grid: { left: 50, right: 20, top: 20, bottom: 40 },
      xAxis: { type: "value", scale: true },
      yAxis: { type: "value", scale: true },
      series: [
        { type: "line", data: [[1, 10], [2, 20], [3, 15]] },
        ...(withAnnotations
          ? [annotationSeries({ panelIndex: 0, annotations, xAxisIndex: 0, yAxisIndex: 0, categories: null, xLog: false, yLog: false, fontFamily: "sans-serif" })]
          : []),
      ],
    });
    const model = (chart as any).getModel();
    const extent = (axis: string) => model.getComponent(axis, 0).axis.scale.getExtent();
    const out = { x: extent("xAxis"), y: extent("yAxis"), svg: chart.renderToSVGString(), px: chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [2, 20]) };
    chart.dispose();
    return out;
  };

  it("注釈のデータは軸の範囲を広げず、注釈の図形が svg に描かれる", () => {
    const without = render(false);
    const withAnn = render(true);
    expect(withAnn.x).toEqual(without.x);
    expect(withAnn.y).toEqual(without.y);
    expect(withAnn.px).toEqual(without.px);
    expect(withAnn.svg).toContain("Peak 96 °C");
    expect(withAnn.svg).toContain("<polygon");
    expect(without.svg).not.toContain("Peak 96 °C");
  });

  it("項目の軸: 帯の中の位置（小数）が丸められず、項目の中央 + 帯の幅 × off の位置に描かれる", () => {
    const cats = ["a", "b", "c"];
    const chart = echarts.init(null as unknown as HTMLElement, undefined, { renderer: "svg", ssr: true, width: 600, height: 300 });
    const ann = [A({ id: "t", kind: "text", color: "blue", at: { x: { cat: "b", off: 0.25 }, y: 5 }, text: "here" })];
    chart.setOption({
      animation: false,
      grid: { left: 50, right: 20, top: 20, bottom: 40 },
      xAxis: { type: "category", data: cats },
      yAxis: { type: "value" },
      series: [
        { type: "bar", data: [3, 6, 4] },
        annotationSeries({ panelIndex: 0, annotations: ann, xAxisIndex: 0, yAxisIndex: 0, categories: cats, xLog: false, yLog: false, fontFamily: "sans-serif" }),
      ],
    });
    const svg = chart.renderToSVGString();
    const m = /transform="translate\(([\d.]+) ([\d.-]+)\)"[^>]*>here</.exec(svg);
    expect(m).not.toBeNull();
    const band = 530 / 3;
    expect(Number(m![1])).toBeCloseTo(50 + 1.5 * band + 0.25 * band, 0);
    // 画面の位置からの逆変換も同じ位置に戻る
    const proj = createProjection(chart as unknown as ConvertChart, {
      xAxisIndex: 0, yAxisIndex: 0, grid: { left: 50, top: 20, width: 530, height: 240 }, categories: cats, xLog: false, yLog: false,
    });
    const px = proj.toPx((ann[0] as any).at)!;
    expect(px.x).toBeCloseTo(Number(m![1]), 0);
    const back = proj.fromPx(px.x, px.y)!;
    expect((back.x as any).cat).toBe("b");
    expect((back.x as any).off).toBeCloseTo(0.25, 2);
    chart.dispose();
  });
});

describe("点検で直したところ", () => {
  it("200 字を超える項目名も、読み込みで切った名前から見つかる", () => {
    const long = "あ".repeat(CHART_ANNOTATION_CAT_MAX + 50);
    const cats = ["短い", long];
    const parsed = parseChartAnnotations([
      { kind: "text", at: { x: { cat: long, off: 0 }, y: 1 }, text: "長い項目" },
    ]);
    const at = (parsed[0] as { at: { x: { cat: string } } }).at;
    expect(at.x.cat.length).toBe(CHART_ANNOTATION_CAT_MAX);
    expect(categoryIndexOf(cats, at.x.cat)).toBe(1);
    expect(categoryIndexOf(cats, "短い")).toBe(0);
    expect(categoryIndexOf(cats, "無い")).toBe(-1);
  });
  it("画面の位置は枠の周りの一定の範囲に収める", () => {
    expect(clampToPanel(1e29, 100, 200)).toBe(100 + 200 + 200 * ANNOTATION_PX_MARGIN);
    expect(clampToPanel(-1e29, 100, 200)).toBe(100 - 200 * ANNOTATION_PX_MARGIN);
    expect(clampToPanel(150, 100, 200)).toBe(150);
  });
});
