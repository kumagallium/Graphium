import { describe, expect, it } from "vitest";
import { collectNoteTables, columnToLines } from "./table-columns";

const cell = (text: string) => [{ type: "text", text, styles: {} }];
const tableBlock = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});

describe("collectNoteTables", () => {
  it("BlockNote の table を出てくる順に一覧し、子ブロックの中も辿る", () => {
    const blocks = [
      tableBlock("t1", [["x", "y"], ["1", "2"]]),
      { id: "p", type: "paragraph", children: [tableBlock("t2", [["a"], ["z"]])] },
    ];
    const tables = collectNoteTables(blocks);
    expect(tables.map((t) => [t.id, t.kind, t.ordinal])).toEqual([["t1", "table", 1], ["t2", "table", 2]]);
    expect(tables[0].data).toEqual({ headers: ["x", "y"], rows: [["1", "2"]] });
  });

  it("データ表ブロックは見出しと素材から読む手段を持つ（本文が未読なら data は null）", () => {
    const source = JSON.stringify({ kind: "delimited-file", fileName: "plate.csv", fileId: "f1", options: { headerRow: 1, endRow: 999, delimiter: "comma", collapseConsecutive: false } });
    const tables = collectNoteTables([{ id: "d1", type: "dataTable", props: { source, caption: "測定" }, children: [] }]);
    expect(tables).toHaveLength(1);
    expect(tables[0]).toMatchObject({ id: "d1", kind: "dataTable", label: "測定" });
    expect(typeof tables[0].load).toBe("function");
  });

  it("only を渡すと、その id の表だけ一覧する（番号は全体の順のまま）", () => {
    const blocks = [tableBlock("t1", [["x"], ["1"]]), tableBlock("t2", [["a"], ["z"]])];
    const tables = collectNoteTables(blocks, new Set(["t2"]));
    expect(tables.map((t) => [t.id, t.ordinal])).toEqual([["t2", 2]]);
  });

  it("空・壊れた入力でも落ちない", () => {
    expect(collectNoteTables(undefined)).toEqual([]);
    expect(collectNoteTables([null, { type: "table", content: { rows: [] } }, { type: "dataTable", props: {} }])).toEqual([]);
  });
});

describe("columnToLines", () => {
  const data = { headers: ["name", "val"], rows: [["a", "1"], ["b", "２,500"], ["c", ""], ["d", "12 mm"]] };
  it("見出し行を除き、空のセルを飛ばす", () => {
    expect(columnToLines(data, 0, false)).toEqual(["a", "b", "c", "d"]);
    expect(columnToLines(data, 1, false)).toEqual(["1", "２,500", "12 mm"]);
  });
  it("数の配列向けには、数に読める値を数の書き方にそろえる（読めない値はそのまま残す）", () => {
    expect(columnToLines(data, 1, true)).toEqual(["1", "2500", "12 mm"]);
  });
});
