import { describe, expect, it } from "vitest";

import { collectTableTexts } from "../../blocks/calc/table-scope";
import { pythonInputsDigest, pythonRowsSignature } from "../../blocks/python/tables";
import { SUPPORTED_LOCALES, getLocale, syncLocale } from "../../i18n";
import { parsePythonOutput, stringifyPythonOutput, type PythonOutput } from "../python-block/python";
import { tableDisplayNamesOf } from "../table-meta/auto-name";
import { liveBlocksOf } from "./live-blocks";
import { withoutStalePythonRecords } from "./stale-python-records";

const HEADERS = ["材料", "質量", "比率"];
const ROWS = [["強力粉", "250", ""], ["水", "175", ""]];

const table = (id: string, headers = HEADERS, rows = ROWS) => ({
  id,
  type: "table",
  props: {},
  content: {
    type: "tableContent",
    headerRows: 1,
    rows: [headers, ...rows].map((r) => ({
      cells: r.map((t) => ({ type: "tableCell", props: {}, content: [{ type: "text", text: t, styles: {} }] })),
    })),
  },
  children: [],
});

const base: PythonOutput = {
  v: 1,
  ranAt: "2026-01-01T00:00:00.000Z",
  codeSha256: "0".repeat(64),
  runtime: "pyodide 314.0.8",
  packages: [],
  stdout: "表示した文字",
  stderr: "",
  repr: "",
  error: "",
  images: [],
};
const write = (tableBlockId: string, column: string, headers = HEADERS, rows = ROWS) => ({
  tableBlockId,
  column,
  texts: ["100", "70"],
  rows: pythonRowsSignature({ headers, rows }, column),
});
const python = (more: Partial<PythonOutput>, id = "py") => ({
  id,
  type: "python",
  props: { code: "print(1)", output: stringifyPythonOutput({ ...base, ...more }) },
  children: [],
});

const strip = (blocks: any[], tableMeta?: any) => withoutStalePythonRecords(blocks, liveBlocksOf(blocks), tableMeta);
const outputOf = (blocks: any[], tableMeta?: any) => parsePythonOutput(strip(blocks, tableMeta).find((b) => b.type === "python").props.output);

describe("withoutStalePythonRecords", () => {
  it("いまの表に当たる控えは残す（同じ参照を返す）", () => {
    const blocks = [table("t"), python({ writes: [write("t", "比率"), write("t", "材料")] })];
    expect(strip(blocks)).toBe(blocks);
  });

  it("表・列・行を消した控えだけを落とし、出力の残りは変えない", () => {
    const writes = [write("t", "比率"), write("gone-table", "比率"), write("t", "消した列", ["材料", "消した列"])];
    expect(outputOf([table("t"), python({ writes })])).toEqual({ ...base, writes: [writes[0]] });
    // 行を消した・並べ替えたあとは、どの列の控えも当たらない（欄ごと無くす）
    for (const rows of [[ROWS[0]], [ROWS[1], ROWS[0]]]) {
      expect(outputOf([table("t", HEADERS, rows), python({ writes: [writes[0]] })])).toEqual(base);
    }
  });

  it("表ごとの控え: 1 列でも当たらなければ、控えごと落とす", () => {
    const whole = { tableBlockId: "t", headers: HEADERS, rows: ROWS };
    const blocks = [table("t"), python({ tableWrites: [whole] })];
    expect(strip(blocks)).toBe(blocks);
    expect(outputOf([table("t", ["材料", "質量"], ROWS.map((r) => r.slice(0, 2))), python({ tableWrites: [whole] })])).toEqual(base);
    expect(outputOf([table("t", HEADERS, [ROWS[0]]), python({ tableWrites: [whole] })])).toEqual(base);
  });

  it("データ表への控えは、表が残っていれば残す（行は素材の側にあり、ここでは読めない）", () => {
    const writes = [write("d", "比率")];
    const blocks = [{ id: "d", type: "dataTable", props: {}, children: [] }, python({ writes })];
    expect(strip(blocks)).toBe(blocks);
    expect(outputOf([python({ writes })])).toEqual(base);
  });

  it("読んだ表の控え: いまの本文に無い、表と列の名前だけを外す", () => {
    const data = { id: "d", type: "dataTable", props: { caption: "測定" }, children: [] };
    const metas = { t: { caption: "配合" } };
    const kept = { sha256: "1".repeat(64), tables: ["配合", "表 2"], skip: [["配合", "比率"]] as [string, string][] };
    const blocks = [table("t"), table("t2"), python({ inputs: kept })];
    const auto = tableDisplayNamesOf(blocks, metas).get("t2")!;
    const inputs = { ...kept, tables: ["配合", auto] };
    const same = [table("t"), table("t2"), python({ inputs })];
    expect(strip(same, metas)).toBe(same);

    const stale = { ...inputs, tables: [...inputs.tables, "前の名前"], skip: [...inputs.skip, ["配合", "消した列"], ["前の名前", "比率"]] as [string, string][] };
    expect(outputOf([table("t"), table("t2"), python({ inputs: stale })], metas)).toEqual({ ...base, inputs });
    expect(outputOf([python({ inputs: stale })], metas)).toEqual({ ...base, inputs: { ...inputs, tables: [], skip: [] } });
    // データ表の列は素材の側にあって読めないので、表が残っていれば残す
    const ofData = [data, python({ inputs: { ...kept, tables: ["測定"], skip: [["測定", "計算した列"]] } })];
    expect(strip(ofData)).toBe(ofData);
  });

  it("表の名前を変えたノートの写しでも、「表が変わっています」は出たまま", async () => {
    const digestOf = (blocks: any[], metas: any, { tables, skip }: { tables: string[]; skip: [string, string][] }) =>
      pythonInputsDigest(collectTableTexts(blocks, tableDisplayNamesOf(blocks, metas)), tables, skip);
    const read = { tables: ["配合", "結果"], skip: [["結果", "比率"]] as [string, string][] };
    const before = { t: { caption: "配合" }, t2: { caption: "結果" } };
    const sha256 = (await digestOf([table("t"), table("t2")], before, read))!;
    const blocks = [table("t"), table("t2"), python({ inputs: { sha256, ...read } })];
    expect(strip(blocks, before)).toBe(blocks);
    for (const after of [{ ...before, t2: { caption: "まとめ" } }, {}]) {
      const { inputs } = outputOf(blocks, after)!;
      expect(inputs!.sha256).toBe(sha256);
      expect(await digestOf(blocks, after, inputs!)).not.toBe(sha256);
    }
  });

  it.each(SUPPORTED_LOCALES)("名前の無い表の自動の名前は、実行したあとで画面の言語を変えても残す（%s で実行）", (ranIn) => {
    const tables = [table("t"), table("t2")];
    const current = getLocale();
    try {
      syncLocale(ranIn);
      const name = tableDisplayNamesOf(tables, undefined).get("t2")!;
      const blocks = [...tables, python({ inputs: { sha256: "1".repeat(64), tables: [name], skip: [[name, "比率"]] } })];
      for (const locale of SUPPORTED_LOCALES) {
        syncLocale(locale);
        expect(strip(blocks)).toBe(blocks);
        expect(outputOf([tables[0], blocks[2]])!.inputs).toMatchObject({ tables: [], skip: [] });
      }
    } finally {
      syncLocale(current);
    }
  });

  it("別の種類に変わったブロックへの控えも落とす", () => {
    expect(outputOf([{ id: "t", type: "paragraph", props: {}, children: [] }, python({ writes: [write("t", "比率")] })])).toEqual(base);
  });

  it("読めない結果は、まるごと落とす（画面にも出ない）。結果がまだ無いブロックには触らない", () => {
    const broken = { ...python({}), props: { code: "x", output: '{"v":1,"writes":[{"texts":["値"]}]}' } };
    expect(strip([broken])[0].props).toEqual({ code: "x", output: "" });
    const empty = [{ ...python({}), props: { code: "x", output: "" } }];
    expect(strip(empty)).toBe(empty);
  });

  it("入れ子の中も見る。触らないブロックは同じ参照のまま、もとのブロックは書き換えない", () => {
    const inner = python({ writes: [write("gone-table", "比率")] }, "inner");
    const blocks = [table("t"), { id: "step", type: "step", props: {}, children: [inner, table("t2")] }];
    const before = structuredClone(blocks);
    const next = strip(blocks) as any[];
    expect(parsePythonOutput(next[1].children[0].props.output)).toEqual(base);
    expect(next[0]).toBe(blocks[0]);
    expect(next[1].children[1]).toBe((blocks[1] as any).children[1]);
    expect(blocks).toEqual(before);
  });

  it("Python のブロックが無いノートは、同じ参照を返す", () => {
    const blocks = [table("t")];
    expect(strip(blocks)).toBe(blocks);
  });
});
