import { describe, expect, it } from "vitest";
import { extractedTableOf, extractSourceOf, planExtraction, readColumnTexts } from "./extract";
import { buildCalcView, sliceView } from "./table-view";
import { applyCalcWritebacks, parseCalcTargets } from "./writeback";
import { remapCalcTargetsProp } from "./remap-targets";

const tables = { ZEM: { "T (K)": { values: [300, 400] }, S: { values: [1, null] } } };
const plan = async (borrowed: string[], source: string, targets = {}) => {
  const whole = await buildCalcView([...borrowed, source].join("\n"), tables, { ZEM: ["300", "400"] });
  const view = sliceView(whole, borrowed.length, whole.lines.length);
  return planExtraction(view.groups[0], { source, borrowed, targets, tables, rowNames: { ZEM: ["300", "400"] }, prettyUnit: (u) => u, rowNameHeader: "名前" });
};

describe("planExtraction", () => {
  it("式の中で直に読んだ列と、上のブロックの列も入れる。空欄は空のまま", async () => {
    const p = await plan(['T = col("ZEM","T (K)") * 1 K  # 温度'], 'y = T * col("ZEM","S")');
    expect(p.headers).toEqual(["温度 (K)", "S", "y (K)"]);
    expect(p.rows).toEqual([["300", "1", "300"], ["400", "", ""]]);
    expect(p.source).toBe('y = T * col("ZEM","S")');
    expect(p.targets("new")).toEqual({
      "T#1": { tableBlockId: "new", column: "温度 (K)", unit: "K" },
      '["ZEM","S"]#1': { tableBlockId: "new", column: "S", unit: "" },
      "y#1": { tableBlockId: "new", column: "y (K)", unit: "K" },
    });
  });

  it("同じ見出しは番号で分け、取り出しごとに番号を進める", async () => {
    const p = await plan([], 'a = col("ZEM","S") * 2  # 値\nb = a * 2  # 値', { "a#1": { tableBlockId: "old", column: "値", unit: "" } });
    expect(p.headers.slice(-2)).toEqual(["値", "値 2"]);
    expect(Object.keys(p.targets("new"))).toContain("b#2");
  });
});

describe("取り出した表へのつながり", () => {
  it("キーから、何を書くかを読む。形の違うものは無視する", () => {
    expect(extractSourceOf("ZT#12")).toEqual({ name: "ZT" });
    expect(extractSourceOf('["A#B","c"]#2')).toEqual({ table: "A#B", column: "c" });
    expect(extractSourceOf("ZT")).toBeNull();
    expect(extractSourceOf("[broken#1")).toBeNull();
  });

  it("1 列目は書いてあるとおりの文字、ほかの列は数（単位がばらばらなら単位も）", () => {
    const t = { A: { name: { values: [null] }, m: { values: [3], cellUnits: ["mg"] } } };
    expect(readColumnTexts({ table: "A", column: "name" }, t, { A: ["BaCO3"] })).toEqual(["BaCO3"]);
    expect(readColumnTexts({ table: "A", column: "m" }, t, { A: ["BaCO3"] })).toEqual(["3 mg"]);
    expect(readColumnTexts({ table: "A", column: "x" }, t)).toBeNull();
  });

  it("単位は保存と複製（id の貼り替え）を通っても残る", () => {
    const raw = JSON.stringify({ "a#1": { tableBlockId: "old", column: "a (g)", unit: "g" } });
    expect(parseCalcTargets(raw)["a#1"].unit).toBe("g");
    expect(JSON.parse(remapCalcTargetsProp(raw, new Map([["old", "new"]]))!)["a#1"]).toEqual({ tableBlockId: "new", column: "a (g)", unit: "g" });
  });

  it("表が消えていたら、取り出していないものとして扱う", async () => {
    const view = await buildCalcView("a = [1, 2]");
    const targets = { "a#1": { tableBlockId: "x", column: "a", unit: "" } };
    expect(extractedTableOf(view.groups[0], ["a = [1, 2]"], targets, new Set(["x"]))).toBe("x");
    expect(extractedTableOf(view.groups[0], ["a = [1, 2]"], targets, new Set())).toBeNull();
  });
});

describe("行を足す書き戻し", () => {
  const fake = () => {
    const block: any = { id: "x", type: "table", content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "a" }]] }, { cells: [[]] }] } };
    let updates = 0;
    const editor = { getBlock: () => block, updateBlock: (_: string, p: any) => { updates += 1; block.content = p.content; } };
    return { editor, rows: () => block.content.rows.slice(1).map((r: any) => r.cells[0].map((c: any) => c.text).join("")), updates: () => updates };
  };
  const req = (texts: string[]) => ({ tableBlockId: "x", column: "a", texts, grow: true });

  it("値の数まで行を足し、減ったら空にする。同じなら書かない", () => {
    const f = fake();
    applyCalcWritebacks(f.editor, { c: [req(["1", "2", "3"])] });
    applyCalcWritebacks(f.editor, { c: [req(["1", "2", "3"])] });
    expect(f.rows()).toEqual(["1", "2", "3"]);
    expect(f.updates()).toBe(1);
    applyCalcWritebacks(f.editor, { c: [req(["9"])] });
    expect(f.rows()).toEqual(["9", "", ""]);
  });

  it("計算ブロックを複製しても、2 つが同じ列を書き合わない", () => {
    const f = fake();
    for (let i = 0; i < 3; i++) applyCalcWritebacks(f.editor, { c: [req(["1"])], copy: [req(["2"])] });
    expect(f.rows()).toEqual(["1"]);
    expect(f.updates()).toBe(1);
  });
});
