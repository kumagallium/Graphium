import { describe, expect, it } from "vitest";
import type { ChatEditChange, ChatEditProposal } from "../../../../lib/document-types";
import { buildReviewModel, canForce } from "./review-model";

const text = (s: string, styles = {}) => ({ type: "text", text: s, styles });
const p = (id: string, s: string, over: object = {}) => ({ id, type: "paragraph", props: {}, content: [text(s)], children: [], ...over });
const proposal = (...changes: ChatEditChange[]): ChatEditProposal => ({ id: "p", target: { kind: "note", id: "n", title: "" }, changes });
const all = () => true;

describe("buildReviewModel", () => {
  it("本文の順に並べ、チャートなどの案は入れない", () => {
    const blocks = [p("a", "1", { children: [p("b", "2")] }), p("c", "3")];
    const m = buildReviewModel(blocks, proposal(
      { id: "x", op: "delete", blockId: "c", before: "3" },
      { id: "y", op: "replace", blockId: "b", before: "2", after: "20" },
      { id: "z", op: "chart", blockId: "a", before: "{}", after: "{}" },
    ), all);
    expect(m.rows.map((r) => [r.id, r.mode])).toEqual([["y", "inline"], ["x", "inline"]]);
  });

  it("決め終わった変更は出さず、相手の段落が無い変更は missing に入れる", () => {
    const m = buildReviewModel([p("a", "1")], proposal(
      { id: "done", op: "delete", blockId: "a", before: "1" },
      { id: "gone", op: "delete", blockId: "zz", before: "?" },
    ), (id) => id !== "done");
    expect(m).toEqual({ rows: [], missing: ["gone"] });
  });

  it("案のあとに自分でも直した段落は conflict。足すだけの案は conflict にしない", () => {
    const m = buildReviewModel([p("a", "自分で直した")], proposal(
      { id: "r", op: "replace", blockId: "a", before: "元", after: "AI" },
      { id: "i", op: "insert", blockId: "a", before: "元", after: "追記" },
    ), all);
    expect(m.rows.map((r) => r.mode)).toEqual(["conflict", "whole"]);
    expect(m.rows[0].added[0].runs[0].text).toBe("AI");
  });

  it("見出しへの変更や太字の付け外しは、文の中の印では言い表せないので全体で見せる", () => {
    const one = (after: string) =>
      buildReviewModel([p("a", "まとめ")], proposal({ id: "r", op: "replace", blockId: "a", before: "まとめ", after }), all).rows[0];
    expect(one("## まとめ").mode).toBe("whole");
    expect(one("**まとめ**").mode).toBe("whole");
    expect(one("まとめと課題").mode).toBe("inline");
  });

  it("1 つの段落を 2 つに分ける案は、1 つ目を重ね、残りを下に足す", () => {
    const row = buildReviewModel([p("a", "混ぜる")], proposal(
      { id: "r", op: "replace", blockId: "a", before: "混ぜる", after: "よく混ぜる\n\n30 分おく" }), all).rows[0];
    expect(row.mode).toBe("inline");
    expect(row.added.map((b) => b.runs[0].text)).toEqual(["30 分おく"]);
  });

  it("あとからリンクが入った段落は conflict で、AI の案は選べない", () => {
    const blocks = [{ ...p("a", ""), content: [{ type: "link", href: "https://example.com", content: [text("元")] }] }];
    const row = buildReviewModel(blocks, proposal({ id: "r", op: "replace", blockId: "a", before: "元", after: "AI" }), all).rows[0];
    expect(row.mode).toBe("conflict");
    expect(canForce(blocks, row)).toBe(false);
  });
});
