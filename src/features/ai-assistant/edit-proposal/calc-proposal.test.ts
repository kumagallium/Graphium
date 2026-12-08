import { describe, expect, it } from "vitest";
import { applyEditChange } from "./edit-ops";
import { calcPayloadRefs, cleanCalcName, trialEvaluateCalc, type CalcTrialEvaluator } from "./calc-proposal";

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
