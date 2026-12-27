// 表の中の数（セルの結合数・見出しの行数と列数）を、表の中に収まる値にそろえる

import { describe, expect, it } from "vitest";
import { boundHeaderCounts, boundSpanProps, boundTableNumbers, headerCountFits, rowsTooUneven, tableColumnCount } from "./table-bounds";

const text = (t: string) => ({ type: "text", text: t, styles: {} });
const cell = (props: Record<string, unknown>, s = "a") => ({ type: "tableCell", props, content: [text(s)] });
const content = (rows: any[][], extra: Record<string, unknown> = {}): any => ({
  type: "tableContent",
  rows: rows.map((cells) => ({ cells })),
  ...extra,
});

describe("rowsTooUneven", () => {
  const rows = (...lengths: number[]) => lengths.map((n) => ({ cells: Array.from({ length: n }, () => 0) }));

  it("長方形の表と、後ろを省いた行のある表は当てはまらない", () => {
    expect(rowsTooUneven([])).toBe(false);
    expect(rowsTooUneven(rows(...Array(5_000).fill(30)))).toBe(false);
    expect(rowsTooUneven(rows(60, ...Array(3_000).fill(2)))).toBe(false);
  });

  it("1 行だけ長い表を行の数だけ埋めることになるなら当てはまる", () => {
    expect(rowsTooUneven(rows(447, ...Array(447).fill(1)))).toBe(false);
    expect(rowsTooUneven(rows(449, ...Array(449).fill(1)))).toBe(true);
  });

  it("cells が配列でない行・null の行は、セルの無い行として数える", () => {
    expect(rowsTooUneven([{ cells: Array(200_002).fill(0) }, null, { cells: 5 }])).toBe(false);
    expect(rowsTooUneven([...rows(100), ...Array(30_000).fill(null)])).toBe(true);
  });
});

describe("tableColumnCount", () => {
  it("列幅の数と、いちばんセルの多い行のセルの数の、大きいほう", () => {
    expect(tableColumnCount(content([[cell({})], [cell({}), cell({})]]))).toBe(2);
    expect(tableColumnCount(content([[cell({})]], { columnWidths: [null, 100, null] }))).toBe(3);
    expect(tableColumnCount(content([[cell({}), cell({})]], { columnWidths: [null] }))).toBe(2);
    expect(tableColumnCount(content([[cell({})]], { columnWidths: 5 }))).toBe(1);
  });

  it("cells が配列でない行・null の行は数えない", () => {
    expect(tableColumnCount({ rows: [null, { cells: 5 }, {}, { cells: [cell({})] }] })).toBe(1);
    expect(tableColumnCount({ rows: [] })).toBe(0);
  });

  it("行がとても多い表でも投げない", () => {
    const rows = Array.from({ length: 300_000 }, () => ({ cells: [[text("a")]] }));
    expect(tableColumnCount({ rows })).toBe(1);
  });
});

describe("boundSpanProps", () => {
  it("収まる結合数は、同じオブジェクトのまま返す", () => {
    for (const props of [{}, { colspan: 1 }, { colspan: 3, rowspan: 2, textColor: "red" }, { rowspan: 2 }]) {
      expect(boundSpanProps(props, 3, 2)).toBe(props);
    }
  });

  it("はみ出す値・整数でない値・1 未満・数でない値は外し、ほかの欄は残す", () => {
    for (const bad of [4, 50000, 2_000_000, 1e21, 0, -1, 1.5, NaN, Infinity, "2", true, null, { a: 1 }, [2]]) {
      expect(boundSpanProps({ colspan: bad, rowspan: bad, textColor: "red" }, 3, 3), String(bad)).toEqual({
        textColor: "red",
      });
    }
  });

  it("片方だけ外す", () => {
    expect(boundSpanProps({ colspan: 2, rowspan: 9 }, 3, 3)).toEqual({ colspan: 2 });
    expect(boundSpanProps({ colspan: 9, rowspan: 2 }, 3, 3)).toEqual({ rowspan: 2 });
  });

  it("props がオブジェクトでなければそのまま返す", () => {
    for (const props of [undefined, null, 5, "x"]) expect(boundSpanProps(props, 3, 3)).toBe(props);
  });
});

describe("headerCountFits / boundHeaderCounts", () => {
  it("0 以上の整数で、上限までの数だけを通す。数でない値は通す", () => {
    for (const ok of [0, 1, 3, undefined, null, true, "1", { a: 1 }]) expect(headerCountFits(ok, 3), String(ok)).toBe(true);
    for (const bad of [4, 1_000_000_000, 4_294_967_295, 1e21, -1, 1.5, NaN, Infinity]) {
      expect(headerCountFits(bad, 3), String(bad)).toBe(false);
    }
  });

  it("収まらない数はキーごと外し、ほかの欄は残す", () => {
    const base = content([[cell({}), cell({})]], { columnWidths: [null, null], futureField: "keep" });
    const out = boundHeaderCounts({ ...base, headerRows: 1_000_000_000, headerCols: 1 }, 2);
    expect("headerRows" in out).toBe(false);
    expect(out.headerCols).toBe(1);
    expect((out as any).futureField).toBe("keep");
    expect(out.rows).toBe(base.rows);
  });

  it("収まる数は同じオブジェクトのまま返す", () => {
    const ok = { ...content([[cell({}), cell({})]]), headerRows: 1, headerCols: 2 };
    expect(boundHeaderCounts(ok, 2)).toBe(ok);
  });
});

describe("boundTableNumbers", () => {
  it("今の版が書く表は、同じオブジェクトのまま返す", () => {
    const tables = [
      // 3 列 × 3 行。横に 2 列つないだセル・縦に 3 行つないだセル・縦に 2 行つないだセル
      content(
        [
          [cell({ colspan: 2, rowspan: 1 }), cell({ colspan: 1, rowspan: 3 })],
          [cell({ colspan: 1, rowspan: 2 }), cell({ colspan: 1, rowspan: 1 })],
          [cell({ colspan: 1, rowspan: 1 })],
        ],
        { columnWidths: [100, null, 80], headerRows: 1, headerCols: 1 },
      ),
      // すべての行を 3 列ぶんつないだ表（セルの数より列が多い）
      content([[cell({ colspan: 3 })], [cell({ colspan: 3 })]], { columnWidths: [null, null, null] }),
      // 古い形（セルが配列）
      content([[[text("a")], [text("b")]]]),
    ];
    for (const table of tables) expect(boundTableNumbers(table)).toBe(table);
  });

  it("はみ出す結合数と見出しの数だけを外す（触らない行・セルは同じオブジェクト）", () => {
    const untouchedRow = [cell({}), cell({ colspan: 1, rowspan: 1 })];
    const table = content([[cell({ colspan: 50000, rowspan: 2, textColor: "red" }), cell({})], untouchedRow], {
      columnWidths: [null, null],
      headerRows: 1_000_000_000,
      headerCols: 1,
    });
    const out = boundTableNumbers(table);
    expect(out.rows[0].cells[0].props).toEqual({ rowspan: 2, textColor: "red" });
    expect(out.rows[0].cells[1]).toBe(table.rows[0].cells[1]);
    expect(out.rows[1]).toBe(table.rows[1]);
    expect("headerRows" in out).toBe(false);
    expect(out.headerCols).toBe(1);
    expect(out.columnWidths).toBe(table.columnWidths);
  });

  it("rowspan は残りの行数まで", () => {
    const out = boundTableNumbers(
      content([[cell({ rowspan: 2 }), cell({ rowspan: 3 })], [cell({ rowspan: 1 }), cell({ rowspan: 2 })]]),
    );
    expect(out.rows.map((row: any) => row.cells.map((c: any) => c.props.rowspan))).toEqual([
      [2, undefined],
      [1, undefined],
    ]);
  });

  it("表の content でない値・壊れた行はそのまま返す", () => {
    for (const value of [undefined, null, 5, "x", [text("a")], { type: "tableContent" }, { rows: 5 }]) {
      expect(boundTableNumbers(value)).toBe(value);
    }
    const broken = { type: "tableContent", rows: [null, { cells: 5 }, { cells: [null, 5, "x", [text("a")]] }] };
    expect(boundTableNumbers(broken)).toBe(broken);
  });
});
