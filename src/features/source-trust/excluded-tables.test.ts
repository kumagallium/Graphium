import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { publishTableColumns } from "../../blocks/calc/table-scope";
import { clearDataTableCache } from "../../blocks/data-table/data";
import { clearAssetTextCache, primeAssetText } from "../data-import/asset-text";
import { __resetAiGateForTest, ensureAiGate, setAiGateIndexes } from "./ai-gate";
import { tableColumnNamesForAi } from "./excluded-tables";
import { emptyTrustFile } from "./trust-file-format";
import { __setTrustFileForTest } from "./trust-store";

const cell = (value: string) => ({ type: "tableCell", content: [{ type: "text", text: value, styles: {} }] });
const table = {
  id: "t1",
  type: "table",
  content: { type: "tableContent", rows: [{ cells: [cell("温度"), cell("時間")] }, { cells: [cell("30"), cell("60")] }] },
  children: [],
};
const dataTable = {
  id: "d1",
  type: "dataTable",
  props: {
    source: JSON.stringify({
      kind: "delimited-file",
      fileName: "log.csv",
      fileId: "m1",
      importedAt: "t",
      options: { headerRow: 1, endRow: 3, delimiter: "comma", collapseConsecutive: false },
    }),
  },
  children: [],
};
// データ表は入れ子（ステップの中）でも同じに扱う
const blocks = [table, { id: "s1", type: "step", props: {}, children: [dataTable] }];
const store = {
  getCaption: (id: string) => (id === "t1" ? "条件" : ""),
  // 計算ブロックがデータ表に足した列
  calcWritebacks: { c1: [{ tableBlockId: "d1", column: "合計", texts: ["1", "2"] }] },
};
const NOTE_TABLE = { name: "条件", columns: ["温度", "時間"] };

beforeEach(() => {
  primeAssetText("m1", "time,yield9\n1,98765\n2,3");
  setAiGateIndexes({ notes: [], media: [{ fileId: "m1" }], memos: [] });
});
afterEach(() => {
  clearAssetTextCache();
  clearDataTableCache();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("AI に伝える表の名前と列名", () => {
  it("印が無ければ、ノートの表もデータ表も、値を除いて並ぶ", async () => {
    __setTrustFileForTest(emptyTrustFile());
    await ensureAiGate();
    const tables = tableColumnNamesForAi(blocks, store);
    expect(tables[0]).toEqual(NOTE_TABLE);
    expect(tables[1]).toEqual({ name: "log", columns: ["time", "yield9", "合計"] });
    expect(JSON.stringify(tables)).not.toContain("98765");
  });

  it("並びは、計算ブロックと Python ブロックが読む一覧と同じ", async () => {
    __setTrustFileForTest(emptyTrustFile());
    await ensureAiGate();
    const wave = {
      ...table,
      content: { type: "tableContent", rows: [{ cells: [cell("試料"), cell("900"), cell("800")] }, { cells: [cell("A"), cell("1"), cell("2")] }] },
    };
    const doc = [wave, dataTable];
    let published: Record<string, object> = {};
    publishTableColumns({ document: doc }, { ...store, setTableColumns: (columns) => (published = columns) });
    expect(tableColumnNamesForAi(doc, store)).toEqual(
      Object.entries(published).map(([name, columns]) => ({ name, columns: Object.keys(columns) })),
    );
  });

  it("「参照しない」の素材を開くデータ表は載せない", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), media: { m1: "excluded" } });
    await ensureAiGate();
    expect(tableColumnNamesForAi(blocks, store)).toEqual([NOTE_TABLE]);
  });

  it("印をまだ読めていなければ、データ表はどれも載せない", () => {
    __setTrustFileForTest(null);
    setAiGateIndexes({ media: null });
    expect(tableColumnNamesForAi(blocks, store)).toEqual([NOTE_TABLE]);
  });
});
