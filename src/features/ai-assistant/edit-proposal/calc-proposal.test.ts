import { describe, expect, it } from "vitest";
import { applyEditChange } from "./edit-ops";
import { calcPayloadRefs, calcReadsColumn, compareCalcColumns, cleanCalcName, trialEvaluateCalc, type CalcTrialEvaluator } from "./calc-proposal";

const para = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const table = (id: string) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "x", styles: {} }]] }, { cells: [[{ type: "text", text: "1", styles: {} }]] }] },
  children: [],
});
const newCalc = (tables: string[]) => JSON.stringify({ type: "calc", props: { source: "y = 1 + 1", tables } });

describe("試し評価", () => {
  it("時間内に終わらなければ、行ではなく時間切れを返す（画面を固めない）", async () => {
    const never: CalcTrialEvaluator = () => new Promise(() => {});
    const slow: CalcTrialEvaluator = (s, t, r, ms) => Promise.race([never(s, t, r, ms), new Promise<null>((res) => setTimeout(() => res(null), ms))]);
    const trial = await trialEvaluateCalc("x = 1", [], {}, slow, 20);
    expect(trial.lines).toEqual([]);
    expect(trial.errors[0].reason).toMatch(/did not finish/);
  });

  it("Worker の無い環境ではその場で評価する", async () => {
    const trial = await trialEvaluateCalc("x = 2 * 3", [], {});
    expect(trial.lines[0]).toMatchObject({ kind: "value", text: "6" });
    expect(trial.errors).toEqual([]);
  });
});

describe("保存された案を信頼しない", () => {
  it("tables に表でないブロックを書いても、置き場所の照合は飛ばせない", () => {
    const blocks = [para("a", "本文"), table("t1"), { id: "img", type: "image", props: {}, children: [] }];
    expect(calcPayloadRefs({ tables: ["img", "t1", 3] }, blocks)).toEqual(["t1"]);
    // 画像の後ろ（本文が無い）は、tables で偽っても置けない
    expect(applyEditChange(blocks, { op: "block", blockId: "img", before: "", after: newCalc(["img"]) })).toMatchObject({ ok: false });
    // 読む表の直後には置ける
    const r = applyEditChange(blocks, { op: "block", blockId: "t1", before: "", after: newCalc(["t1"]) });
    expect(r.ok && r.blocks.map((b: any) => b.type)).toEqual(["paragraph", "table", "calc", "image"]);
  });

  it("書き直しの before が文字列でなければ、例外にせず当てない", () => {
    const blocks = [{ id: "c1", type: "calc", props: { source: "x = 1", results: "" }, children: [] }];
    const r = applyEditChange(blocks, { op: "calc", blockId: "c1", before: null as unknown as string, after: JSON.stringify({ source: "x = 2" }) });
    expect(r).toEqual({ ok: false, reason: "stale" });
  });

  it("名前から見えない文字（双方向の制御・ゼロ幅・タグ文字）を除く", () => {
    expect(cleanCalcName("ZT‮ の​計算\u{E0041}")).toBe("ZT の 計算");
  });
});

describe("変数を受け渡す計算ブロックの書き直し", () => {
  const calc = (id: string, source: string, scope = "note") => ({ id, type: "calc", props: { source, scope }, children: [] });

  it("上のブロックの変数を使う式も試せる。行番号は書き直す式のもの", async () => {
    const blocks = [calc("a", "m = 5\nD = 6.5 g/cm^3"), calc("b", "x = D")];
    const ok = await trialEvaluateCalc("y = 2 * D\nz = 3 m", blocks, {}, undefined, undefined, [], "b");
    expect(ok.errors).toEqual([]);
    expect(ok.lines.map((l) => l.text)).toEqual(["13 g / cm^3", "3 m"]);
    const bad = await trialEvaluateCalc("y = 2 * D\nz = nope", blocks, {}, undefined, undefined, [], "b");
    expect(bad.errors.map((e) => [e.line, e.text])).toEqual([[2, "z = nope"]]);
  });
  it("受け渡さないブロックと、新しいブロックの案では、今までどおり上の変数を使えない", async () => {
    const blocks = [calc("a", "D = 1"), calc("b", "x = 1", "")];
    expect((await trialEvaluateCalc("y = D", blocks, {}, undefined, undefined, [], "b")).errors).toHaveLength(1);
    expect((await trialEvaluateCalc("y = D", blocks, {})).errors).toHaveLength(1);
  });
});

describe("trialEvaluateCalc: 表の見出しの単位を使うブロックの書き直し", () => {
  it("書き戻す列の単位で照らす（本番の書き戻しと同じ値）", async () => {
    const row = (...cells: string[]) => ({ cells: cells.map((text) => [{ type: "text", text, styles: {} }]) });
    const blocks = [
      { id: "t", type: "table", content: { type: "tableContent", rows: [row("rho (mΩ cm)", "σ (S/cm)"), row("1.16", "862.06897"), row("1.30", "769.23077")] }, children: [] },
      { id: "c", type: "calc", props: { source: "x = 1", units: "header" }, children: [] },
    ];
    const name = "P";
    const check = { variable: "s", table: name, column: "σ (S/cm)" };
    const run = (source: string) => trialEvaluateCalc(source, blocks, { t: name }, undefined, undefined, ["s"], "c", { s: { table: name, column: check.column } });
    const matched = async (source: string) => compareCalcColumns(await run(source), [check]).matched.length;
    expect(await matched('s = 1 / col("P","rho (mΩ cm)")')).toBe(1);
    expect(await matched('s = 1000 / col("P","rho (mΩ cm)")')).toBe(0);
  });
});

describe("calcReadsColumn: 式がその列を読んでいるか", () => {
  it("col と table の、どちらの引用符の書き方も見つける", () => {
    for (const read of [`col("秤量", "質量")`, `col('秤量', "質量")`, `column( "秤量" , '質量', "g")`, `table["秤量"]["質量"]`, `table[ '秤量' ][ "質量" ]`]) {
      expect(calcReadsColumn(`a = 1\nb = sum(col("別", "質量")) + sum(${read})`, "秤量", "質量"), read).toBe(true);
    }
    expect(calcReadsColumn(`col("秤量", "日付")`, "秤量", "質量")).toBe(false);
    expect(calcReadsColumn(`table["秤量"]["日付"] + col("別", "質量")`, "秤量", "質量")).toBe(false);
  });

  it("上限いっぱいの細工した式でも、すぐ終わる", () => {
    const start = performance.now();
    for (let i = 0; i < 60; i++) calcReadsColumn(('table["'.repeat(200) + `"]['`.repeat(2000)).slice(0, 6000), "秤量", "質量");
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
