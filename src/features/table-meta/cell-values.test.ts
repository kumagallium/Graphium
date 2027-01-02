import { describe, it, expect } from "vitest";
import { noteTableToRows, sameTableContent, tableLosesContentAsData } from "./table-to-csv";
import { sortRowOrder, sortTableBlock } from "./sort-table";
import { readTableData } from "../../blocks/chart/chart-data";
import { collectTableColumns, collectTableRowNames, readTableColumns } from "../../blocks/calc/table-scope";

const text = (t: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: t, styles });
const sup = (t: string) => text(t, { superscript: true });
const table = (rows: any[][][]) => ({ id: "t1", type: "table", content: { rows: rows.map((cells) => ({ cells })) } });

const block = table([
  [[text("式")], [text("density (cm"), sup("-3"), text(")")]],
  [[text("H"), text("2", { subscript: true }), text("O")], [text("3×10"), sup("19"), text(" cm"), sup("-3")]],
  [[{ type: "link", href: "https://example.com", content: [text("資料")] }], [{ type: "inlineMath", props: { latex: "x^2" } }]],
  [[text("Ca"), sup("2+")], [text("2×10"), sup("18"), text(" cm"), sup("-3")]],
]);

describe("本文の表を値として読む", () => {
  it("上付き・リンク・数式がデータ表で落ちない", () => {
    expect(noteTableToRows(block)).toEqual({
      // 列を名前で指すグラフと計算が切れないよう、見出しは変えない
      headers: ["式", "density (cm-3)"],
      rows: [
        ["H2O", "3×10^19 cm^-3"],
        ["資料", "$x^2$"],
        ["Ca^2+", "2×10^18 cm^-3"],
      ],
    });
  });

  it("上付きの無い表は前と同じ中身とみなす", () => {
    const plain = table([[[text("a")]], [[text("1")]]]);
    expect(sameTableContent({ headers: ["a"], rows: [["1"]] }, noteTableToRows(plain))).toBe(true);
  });

  it("データ表で失われるもの（リンク・画像・見出しの上付き）があるかを見分ける", () => {
    expect(tableLosesContentAsData(table([[[text("cm"), sup("-3")]], [[text("1")]]]))).toBe(true);
    expect(tableLosesContentAsData(block)).toBe(true);
    expect(tableLosesContentAsData(table([[[text("a")]], [[{ type: "inlineImage", props: {} }]]]))).toBe(true);
    expect(tableLosesContentAsData(table([[[text("a")]]]))).toBe(false);
  });

  it("計算は 10 の累乗として読み、単位も揃う", () => {
    const column = readTableColumns(block).get("density (cm-3)");
    expect(column).toEqual({ values: [3e19, null, 2e18], unit: "cm^-3" });
  });

  it("行の名前は列名と同じく ^ を付けずに読む", () => {
    const names = new Map([["t1", "t"]]);
    expect(collectTableRowNames([block], names).t).toEqual(["H2O", "", "Ca2+"]);
    expect(collectTableColumns([block], names).get("t")?.size).toBe(2);
  });

  it("チャートは 10 の累乗として読み、見出しは変えない", () => {
    const data = readTableData(block)!;
    expect(data.headers[1]).toBe("density (cm-3)");
    expect(data.rows[0][1]).toBe("3×10^19 cm^-3");
    // 数でない文字の上付きは、画面に見えている文字のまま（分類の名前が変わらない）
    expect(data.rows[2][0]).toBe("Ca2+");
  });

  it("並べ替えは 10 の累乗の大きさで並ぶ", () => {
    expect(sortRowOrder([["3×10^19"], ["5×10^2"]], { col: 0, dir: "asc" })).toEqual([1, 0]);
    let updated: any;
    const target = table([
      [[text("n")]],
      [[text("10"), sup("19")]],
      [[text("10"), sup("3")]],
    ]);
    sortTableBlock(
      { getBlock: () => target, updateBlock: (_: string, u: any) => (updated = u) },
      "t1",
      0,
      "asc"
    );
    expect(updated.content.rows[1]).toBe(target.content.rows[2]);
  });
});
