import { describe, expect, it } from "vitest";
import { addPlanRowBelow, removePlanRowsOf } from "./plan-row";
import { collectOperationRows } from "../network-graph/plan-flow";
import type { GraphiumDocument } from "../../lib/document-types";

const cell = (text: string) => ({
  type: "tableCell",
  content: text ? [{ type: "text", text, styles: {} }] : [],
  props: { colspan: 1, rowspan: 1 },
});

function plan(): GraphiumDocument {
  return {
    version: 1,
    title: "計画",
    kind: "plan",
    pages: [
      {
        id: "main",
        title: "計画",
        blocks: [
          {
            id: "t1",
            type: "table",
            content: {
              type: "tableContent",
              rows: [
                { cells: [cell("工程"), cell("入力元"), cell("担当")] },
                { cells: [cell("@合成"), cell(""), cell("熊谷")] },
                { cells: [cell("@測定"), cell("合成"), cell("")] },
              ],
            },
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        tableMeta: {
          t1: {
            columns: { 工程: ["note-link"], 入力元: ["planned-input"] },
            noteLinks: { 合成: "n-syn", "@合成": "n-syn", 測定: "n-meas", "@測定": "n-meas" },
          },
        },
      },
    ],
    noteLinks: [
      { targetNoteId: "n-syn", sourceBlockId: "t1", type: "derived_from" },
      { targetNoteId: "n-meas", sourceBlockId: "t1", type: "derived_from" },
    ],
    createdAt: "2026-12-24T09:00:00.000Z",
    modifiedAt: "2026-12-24T09:00:00.000Z",
  } as unknown as GraphiumDocument;
}

describe("addPlanRowBelow", () => {
  it("元のノートの行のすぐ下に、新しいノートの行を足す", () => {
    const next = addPlanRowBelow(plan(), "n-syn", "n-new", "↳ 焼成");
    if (!next) throw new Error("足されなかった");
    const rows = collectOperationRows(next);
    expect(rows.map((r) => [r.name, r.noteId])).toEqual([
      ["@合成", "n-syn"],
      ["@↳ 焼成", "n-new"],
      ["@測定", "n-meas"],
    ]);
    // 入力元は元の行。ほかの列は空
    expect(rows[1].plannedFrom).toEqual(["合成"]);
    expect(rows[1].attrs).toEqual([]);
    expect(rows[1].rowId).toBeUndefined();
    expect(next.noteLinks?.[2]).toEqual({ targetNoteId: "n-new", sourceBlockId: "t1", type: "derived_from" });
  });

  it("元の文書は変えない。行が無い計画・すでに行のあるノートには足さない", () => {
    const doc = plan();
    const before = JSON.stringify(doc);
    addPlanRowBelow(doc, "n-syn", "n-new", "↳ 焼成");
    expect(JSON.stringify(doc)).toBe(before);
    expect(addPlanRowBelow(doc, "n-other", "n-new", "↳ 焼成")).toBeNull();
    expect(addPlanRowBelow(doc, "n-syn", "n-meas", "測定")).toBeNull();
  });

  it("名前の文字の色は元の行に合わせ、行の id は引き継がない", () => {
    const doc = plan();
    doc.pages[0].blocks[0].content.rows[1].cells[0].content[0].styles = { textColor: "blue", tableRowIdentity: "row_a" };
    const next = addPlanRowBelow(doc, "n-syn", "n-new", "↳ 焼成");
    expect(next?.pages[0].blocks[0].content.rows[2].cells[0].content[0].styles).toEqual({ textColor: "blue" });
  });

  it("同じ名前の行があるときは番号を付ける", () => {
    const next = addPlanRowBelow(plan(), "n-syn", "n-new", "測定");
    if (!next) throw new Error("足されなかった");
    const rows = collectOperationRows(next);
    expect(rows[1].name).toBe("@測定 (2)");
    expect(rows[1].noteId).toBe("n-new");
    expect(rows[2].noteId).toBe("n-meas");
  });
});

describe("removePlanRowsOf", () => {
  it("足した行を取り除くと、元の計画と同じになる", () => {
    const original = plan();
    const added = addPlanRowBelow(original, "n-syn", "n-new", "↳ 焼成");
    if (!added) throw new Error("足されなかった");
    const removed = removePlanRowsOf(added, "n-new");
    expect(removed).toEqual(original);
    expect(removePlanRowsOf(original, "n-new")).toBeNull();
  });

  it("条件を書き足した行は残し、ノートとのつながりだけを外す", () => {
    const added = addPlanRowBelow(plan(), "n-syn", "n-new", "↳ 焼成");
    if (!added) throw new Error("足されなかった");
    const rows = added.pages[0].blocks[0].content.rows as any[];
    const at = rows.findIndex((row) => JSON.stringify(row).includes("↳ 焼成"));
    const last = rows[at].cells.length - 1;
    rows[at].cells[last] = cell("900 ℃");
    const removed = removePlanRowsOf(added, "n-new");
    expect(JSON.stringify(removed?.pages[0].blocks)).toContain("900 ℃");
    expect(JSON.stringify(removed?.pages[0].tableMeta)).not.toContain("n-new");
    expect(JSON.stringify(removed?.noteLinks ?? [])).not.toContain("n-new");
  });
});
