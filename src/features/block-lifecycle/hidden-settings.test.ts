// 画面に出なくなった設定を落とす決まり。共有の口を通した試験は shared-scope.test.ts
import { describe, expect, it } from "vitest";

import { parseChartBlockConfig, type ChartBlockConfig } from "../../blocks/chart/chart-config";
import type { TableSource } from "../../lib/document-types";
import { visibleTableSource, withoutHiddenSettings } from "./hidden-settings";
import { liveBlocksOf } from "./live-blocks";

const block = (type: string, props: object, children: unknown[] = []): any => ({ id: type, type, props, children });
const strip = (blocks: any[]) => withoutHiddenSettings(blocks, liveBlocksOf(blocks), undefined);

describe("計算ブロックの送り先", () => {
  const calc = (source: string, targets: string) => block("calc", { source, results: "[]", targets, name: "計算" });
  const targetsOf = (source: string, targets: string) => strip([calc(source, targets)])[0].props.targets;
  const both = JSON.stringify({
    d: { tableBlockId: "t", column: "密度" },
    old: { tableBlockId: "t", column: "ひみつの列" },
  });

  it("いまの式が代入していない変数の分だけを落とす", () => {
    expect(JSON.parse(targetsOf("d = 2 * 3\nd + 1", both))).toEqual({ d: { tableBlockId: "t", column: "密度" } });
    // 「old」を読むだけの行や、コメントの中の「old =」は、代入ではない
    expect(targetsOf("d = old + 1\n# old = 3", both)).not.toContain("ひみつ");
    expect(targetsOf("2 * 3", both)).toBe("");
  });

  it("全部使っていれば、文字列をそのまま残す（送り先の表が無くても、列の名前は画面に出る）", () => {
    const spaced = `{ "d": {"tableBlockId":"消えた表","column":"密度"} }`;
    for (const [source, targets] of [["d = 1", spaced], ["ｄ ＝ 1", spaced], ["", "{}"], ["", ""]]) {
      const blocks = [calc(source, targets)];
      expect(strip(blocks)).toBe(blocks);
    }
  });

  it("読めない控えは空にする", () => {
    for (const broken of ["ひみつ", '["ひみつ"]', '"ひみつ"', "null"]) expect(targetsOf("d = 1", broken)).toBe("");
  });

  it("Object.prototype と同じ名前の変数でも、自前の分だけを見る", () => {
    const raw = `{"__proto__":{"tableBlockId":"t","column":"残す"},"constructor":{"tableBlockId":"t","column":"ひみつ"}}`;
    const next = targetsOf("__proto__ = 1", raw);
    expect(next).toContain("残す");
    expect(next).not.toContain("ひみつ");
    expect(({} as any).column).toBeUndefined();
  });
});

describe("チャートの設定", () => {
  const S = "ひみつ";
  const series = [{ sourceBlockId: "t", xColumn: "x", yColumn: "y" }];
  const chart = (config: object) => block("chart", { config: JSON.stringify(config), sourceBlockId: "" });
  const configOf = (config: object) => JSON.parse(strip([chart(config)])[0].props.config);
  const panels = (rows: number, cols: number, more: object = {}) => ({ rows, cols, ...more });
  const right = [...series, { sourceBlockId: "t", xColumn: "x", yColumn: "z", axis: "right" }];

  it("使っている設定だけなら、同じ参照を返す", () => {
    const config = {
      chartType: "line",
      series: right,
      caption: "図の題",
      xAxisName: "温度",
      yAxisName: "密度",
      yRightAxisName: "圧力",
      panels: panels(1, 2),
      panelAxes: [{ xAxisName: "時間", yRightAxisName: "流量" }],
      marks: [{ kind: "x-line", value: "3", label: "転移点" }, { kind: "y-line", value: "1", panelIndex: 1 }],
      annotations: [{ id: "a", kind: "text", at: { x: 0.5, y: 0.5 }, text: "ここ", color: "red", panelIndex: 1 }],
    };
    const blocks = [chart(config)];
    expect(strip(blocks)).toBe(blocks);
    // 既定のままのチャート・作った直後のチャート
    for (const raw of ["", "{}", JSON.stringify({ series: [] })]) {
      const fresh = [block("chart", { config: raw, sourceBlockId: "" })];
      expect(strip(fresh)).toBe(fresh);
    }
  });

  it("分割を減らして無くなった枠の、軸の名前・目印・注釈を落とす", () => {
    const next = configOf({
      series,
      xAxisName: "残す",
      panels: panels(1, 2),
      panelAxes: [{ xAxisName: "残す" }, { xAxisName: S, yAxisName: S }, { yMin: "7" }],
      marks: [
        { kind: "x-line", value: "3", label: "残す", panelIndex: 1 },
        { kind: "x-line", value: "3", label: "残す" },
        { kind: "x-line", value: "3", label: S, panelIndex: 2 },
      ],
      annotations: [
        { id: "a", kind: "text", at: { x: 0.5, y: 0.5 }, text: "残す", color: "red" },
        { id: "b", kind: "text", at: { x: 0.5, y: 0.5 }, text: S, color: "red", panelIndex: 3 },
      ],
    });
    expect(JSON.stringify(next)).not.toContain(S);
    expect(next.panelAxes).toEqual([{ xAxisName: "残す" }]);
    expect(next.marks.map((m: any) => m.panelIndex)).toEqual([1, undefined]);
    expect(next.annotations.map((a: any) => a.id)).toEqual(["a"]);
  });

  it("右の軸を使っていなければ、その名前と範囲を落とす（どの枠の分も）", () => {
    const config = { panels: panels(1, 2), yRightAxisName: S, yRightMin: "7", yAxisName: "残す", panelAxes: [{ yRightAxisName: S, yAxisName: "残す" }] };
    const next = configOf({ ...config, series });
    expect(next).toEqual({ series, panels: panels(1, 2), yAxisName: "残す", panelAxes: [{ yAxisName: "残す" }] });
    // 使っていれば残す。値だけを使う種類では、右の軸を選んであっても出ない
    expect(configOf({ ...config, series: right }).yRightAxisName).toBe(S);
    for (const chartType of ["histogram", "box"]) expect(JSON.stringify(configOf({ ...config, series: right, chartType }))).not.toContain(S);
  });

  it("つなげた向きの軸は、端の枠の名前だけを残す", () => {
    // 2 段 × 2 列。枠 0・1 が上の段、枠 2・3 が下の段
    const names = (i: number) => ({ xAxisName: `x${i}`, yAxisName: `y${i}`, yRightAxisName: `r${i}` });
    const base = { series: right, ...names(0), panelAxes: [names(1), names(2), names(3)] };
    const used = (more: object) => {
      const next = configOf({ ...base, panels: panels(2, 2, more) });
      return [next, ...next.panelAxes].map((axis: any) => [axis.xAxisName, axis.yAxisName, axis.yRightAxisName].filter(Boolean).join(" "));
    };
    expect(used({})).toEqual(["x0 y0 r0", "x1 y1 r1", "x2 y2 r2", "x3 y3 r3"]);
    expect(used({ joinVertical: true })).toEqual(["x0 y0 r0", "x1 y1 r1", "y2 r2", "y3 r3"]);
    expect(used({ joinHorizontal: true })).toEqual(["x0 y0 r0", "x1", "x2 y2 r2", "x3"]);
    expect(used({ joinVertical: true, joinHorizontal: true })).toEqual(["x0 y0 r0", "x1", "y2 r2", ""]);
  });

  it("ヒストグラムでは、描かれない目印を落とす（ほかの種類に替えれば描かれる）", () => {
    const marks = [{ kind: "x-line", value: "3", label: S }];
    expect(configOf({ series, chartType: "histogram", marks }).marks).toEqual([]);
    expect(configOf({ series, chartType: "bar", marks }).marks).toEqual(marks);
  });

  describe("種類を変えて使わなくなった列", () => {
    const table = { ...block("table", {}), id: "t", content: { rows: [{ cells: ["温度", "密度"].map((text) => [{ type: "text", text }]) }] } };
    const body = [table, { ...block("calc", { source: "d = 2 * 3\nd + 1" }), id: "c" }, { ...block("dataTable", {}), id: "dt" }];
    const columnsOf = (chartType: string, columns: object) => {
      const config = { chartType, series: [{ sourceBlockId: "t", yColumn: "密度", ...columns }] };
      const { sourceBlockId: _source, yColumn: _y, ...left } = JSON.parse(strip([...body, chart(config)])[3].props.config).series[0];
      return left;
    };

    it("いまの種類に無い欄だけを落とす。使っている欄は、表に無い名前でも残す", () => {
      const all = { xColumn: S, errorColumn: S, groupColumn: S };
      for (const type of ["line", "bar", "scatter"]) expect(columnsOf(type, all)).toEqual({ xColumn: S, errorColumn: S });
      expect(columnsOf("histogram", all)).toEqual({});
      expect(columnsOf("box", all)).toEqual({ groupColumn: S });
    });

    it("本文に出ている名前は残す（種類を戻したとき、選び直さなくて済む）", () => {
      const shown = { xColumn: " 温度 ", errorColumn: "d" };
      expect(columnsOf("histogram", { ...shown, groupColumn: S })).toEqual(shown);
      // データ表の列の名前は、素材の側にある。素材を直に読む図では、本文に出ていない
      expect(columnsOf("histogram", { sourceBlockId: "dt", xColumn: "素材の列" })).toEqual({ xColumn: "素材の列" });
      expect(columnsOf("histogram", { sourceBlockId: "asset:f1", xColumn: S })).toEqual({});
    });

    it("系列を持たない前の形と、形の崩れた系列には触らない", () => {
      const legacy = [block("chart", { config: JSON.stringify({ chartType: "histogram", xColumn: "分布を見る列" }), sourceBlockId: "t" })];
      const odd = [chart({ chartType: "histogram", series: [null, "x", 3] })];
      for (const blocks of [legacy, odd]) expect(strip(blocks)).toBe(blocks);
    });
  });

  it("図に出ない形の目印・注釈と、読めない設定は残さない", () => {
    const next = configOf({ series, marks: [{ kind: "x-line", label: S }, S, null], annotations: [{ kind: "text", text: S }, S] });
    expect([next.marks, next.annotations]).toEqual([[], []]);
    for (const raw of [S, `["${S}"]`, `"${S}"`]) expect(strip([block("chart", { config: raw })])[0].props.config).toBe("");
  });

  it("図の読み方は変わらない（落としたあとも、出る軸の名前・目印・注釈は同じ）", () => {
    const raw = {
      chartType: "scatter",
      series,
      caption: "題",
      xAxisName: "温度",
      panels: panels(2, 1, { joinVertical: true }),
      panelAxes: [{ xAxisName: S, yAxisName: "密度" }, { yAxisName: S }],
      marks: [{ kind: "y-band", value: "1", to: "2", label: "範囲", panelIndex: 1 }],
      yRightAxisName: S,
    };
    const read = (config: object): ChartBlockConfig => parseChartBlockConfig(JSON.stringify(config));
    expect(read(configOf(raw))).toEqual({
      ...read(raw),
      yRightAxisName: "",
      panelAxes: [{ yAxisName: "密度" }],
    });
  });
});

describe("表の絞り込みの記録", () => {
  const source = (derivation: object): TableSource =>
    ({
      kind: "delimited-file",
      fileName: "写し.csv",
      derivation: { kind: "filter", fromFileName: "元.csv", fromOptions: {}, columns: ["温度", "密度"], conditions: [], sourceRows: 9, resultRows: 3, ...derivation },
    }) as unknown as TableSource;
  const isInTable = (name: string) => name === "温度";

  it("いまの表に無い列は、数を保ったまま名前だけを空にする", () => {
    expect(visibleTableSource(source({}), isInTable).derivation!.columns).toEqual(["温度", ""]);
  });

  it("書きかけの条件を落とし、効いている条件は残す（印の説明に出る）", () => {
    const active = { column: "温度", op: "gt", value: "300" };
    const next = visibleTableSource(source({ conditions: [active, { column: "ひみつ", op: "gt", value: "" }, null] }));
    expect(next.derivation!.conditions).toEqual([active]);
  });

  it("落とすものが無ければ同じ参照。絞り込みの無い出所・形の崩れた記録も、そのまま返す", () => {
    const same = [source({}), { kind: "delimited-file", fileName: "a.csv" }, { derivation: null }, { derivation: { columns: "x" } }, null];
    for (const value of same) expect(visibleTableSource(value as TableSource)).toBe(value);
  });

  it("データ表のブロックでは、書きかけの条件だけを落とす", () => {
    const active = { column: "温度", op: "gt", value: "300" };
    const table = (conditions: unknown[]) => block("dataTable", { source: JSON.stringify(source({ conditions })) });
    const [next] = strip([table([active, { column: "ひみつ", op: "contains", value: " " }])]);
    expect(JSON.parse(next.props.source)).toEqual(source({ conditions: [active] }));
    const blocks = [table([active]), block("dataTable", { source: "" }), block("dataTable", { source: "読めない" })];
    expect(strip(blocks)).toBe(blocks);
  });
});

describe("ブロックの辿り方", () => {
  const calc = (id: string) => ({ ...block("calc", { source: "1", targets: '{"old":{"tableBlockId":"t","column":"ひみつ"}}' }), id });

  it("入れ子の中も見て、変わらないブロックは同じ参照のまま返す。元のブロックは書き換えない", () => {
    const other = block("paragraph", { textColor: "red" });
    const noProps = { id: "n", type: "step", children: [calc("c")] };
    const blocks = [other, block("quote", {}, [calc("a")]), noProps];
    const before = structuredClone(blocks);
    const next = strip(blocks);
    expect(JSON.stringify(next)).not.toContain("ひみつ");
    expect(next[0]).toBe(other);
    expect(next[1].children[0].id).toBe("a");
    expect(blocks).toEqual(before);
  });

  it("形の崩れたブロックでも投げない", () => {
    const odd = [null, "x", { type: "calc" }, { type: "chart", props: null }, { type: "calc", props: { targets: 3 } }] as any[];
    expect(strip(odd)).toBe(odd);
  });
});
