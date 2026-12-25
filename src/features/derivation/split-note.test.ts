import { describe, expect, it } from "vitest";
import { planNoteSplit } from "./split-note";
import type { GraphiumDocument } from "../../lib/document-types";
import { extractTableCellText, tableRowIdentityOfCell } from "../../lib/table-row-identity";

const STAMP = "2026-12-24T09:00:00.000Z";
const text = (value: string) => ({ type: "text", text: value, styles: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) },
});
const step = (id: string, title: string, children: any[] = []) => ({
  id,
  type: "step",
  content: [text(title)],
  children,
});
const link = (id: string, from: string, to: string, extra: Record<string, unknown> = {}) => ({
  id,
  sourceBlockId: from,
  targetBlockId: to,
  type: "informed_by",
  layer: "prov",
  createdBy: "human",
  ...extra,
});

function note(overrides: Partial<GraphiumDocument["pages"][0]> = {}, docOverrides: Partial<GraphiumDocument> = {}) {
  return {
    version: 1,
    title: "合成",
    pages: [
      {
        id: "main",
        title: "合成",
        blocks: [
          step("weigh", "秤量", [table("weigh-in", [["名前"], ["Li₂CO₃"]])]),
          step("mix", "混合", [table("mix-out", [["名前"], ["混合粉"]])]),
          step("fire", "焼成", [
            table("fire-in", [["名前"], ["混合粉"]]),
            table("fire-out", [["名前"], ["焼成体"]]),
          ]),
          step("xrd", "XRD", [{ id: "xrd-body", type: "paragraph", content: [text("測定")] }]),
        ],
        labels: { "weigh-in": "material", "mix-out": "output", "fire-in": "material", "fire-out": "output" },
        provLinks: [link("l1", "mix", "weigh"), link("l2", "fire", "mix"), link("l3", "xrd", "fire")],
        knowledgeLinks: [],
        tableMeta: { "mix-out": { caption: "できた粉" }, "fire-out": { caption: "焼いた物" } },
        blockAlignments: { "xrd-body": "center", weigh: "left" },
        ...overrides,
      },
    ],
    noteLinks: [
      { targetNoteId: "n-a", sourceBlockId: "mix", type: "derived_from" },
      { targetNoteId: "n-b", sourceBlockId: "xrd", type: "derived_from" },
    ],
    createdAt: STAMP,
    modifiedAt: STAMP,
    ...docOverrides,
  } as unknown as GraphiumDocument;
}

let counter = 0;
const newId = () => `new-${counter++}`;

describe("planNoteSplit", () => {
  it("切り口から下のブロックを、id を変えずに移す", () => {
    const plan = planNoteSplit(note(), "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.kept.pages[0].blocks.map((b: any) => b.id)).toEqual(["weigh", "mix"]);
    expect(plan.movedPage.blocks.map((b: any) => b.id)).toEqual(["fire", "xrd"]);
    expect(plan.movedPage.blocks[0].children.map((b: any) => b.id)).toEqual(["fire-in", "fire-out"]);
    expect(plan.cutTitle).toBe("焼成");
    expect(plan.fromStepId).toBe("mix");
  });

  it("印・表の注釈・配置・noteLinks を、ブロックのある側へ分ける", () => {
    const plan = planNoteSplit(note(), "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.kept.pages[0].labels).toEqual({ "weigh-in": "material", "mix-out": "output" });
    expect(plan.movedPage.labels).toEqual({ "fire-in": "material", "fire-out": "output" });
    expect(Object.keys(plan.kept.pages[0].tableMeta ?? {})).toEqual(["mix-out"]);
    expect(Object.keys(plan.movedPage.tableMeta ?? {})).toEqual(["fire-out"]);
    expect(plan.kept.pages[0].blockAlignments).toEqual({ weigh: "left" });
    expect(plan.movedPage.blockAlignments).toEqual({ "xrd-body": "center" });
    expect(plan.kept.noteLinks?.map((l) => l.targetNoteId)).toEqual(["n-a"]);
    expect(plan.movedNoteLinks.map((l) => l.targetNoteId)).toEqual(["n-b"]);
  });

  it("両端が同じ側の線はその側に残し、前のステップの線は受け渡しに置き換える", () => {
    const plan = planNoteSplit(note(), "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.kept.pages[0].provLinks.map((l) => l.id)).toEqual(["l1"]);
    expect(plan.movedPage.provLinks.find((l) => l.id === "l3")).toBeTruthy();
    const handoff = plan.movedPage.provLinks.find((l) => l.targetNoteId === "p");
    expect(handoff).toMatchObject({
      sourceBlockId: "fire",
      targetBlockId: "mix",
      type: "informed_by",
      layer: "prov",
      targetEntityLabel: "混合粉",
      targetNoteTitle: "合成",
      targetStepTitle: "混合",
    });
    expect(plan.handoffs).toBe(1);
    expect(plan.droppedLinks).toBe(0);
    // 受け取った行は、行の id で線につながり、青い文字になる
    const row = plan.movedPage.blocks[0].children[0].content.rows[1];
    expect(extractTableCellText(row.cells[0])).toBe("混合粉");
    expect(handoff?.sourceEntityId).toBe(tableRowIdentityOfCell(row.cells[0]));
    const cell = Array.isArray(row.cells[0]) ? row.cells[0] : row.cells[0].content;
    expect(cell[0].styles.textColor).toBe("blue");
  });

  it("同じ名前の行が無ければ、前のステップのできたものを行として足して受け取る", () => {
    const plan = planNoteSplit(note(), "p", "xrd", newId, { nameHeader: "名前" });
    if (!plan.ok) throw new Error(plan.reason);
    const handoff = plan.movedPage.provLinks.find((l) => l.targetNoteId === "p");
    expect(handoff).toMatchObject({ sourceBlockId: "xrd", targetBlockId: "fire", targetEntityLabel: "焼成体" });
    // 表が無かったので、使ったものの表を作っている
    const table = plan.movedPage.blocks[0].children[0];
    expect(table.type).toBe("table");
    expect(plan.movedPage.labels[table.id]).toBe("material");
    expect(extractTableCellText(table.content.rows[0].cells[0])).toBe("名前");
    expect(extractTableCellText(table.content.rows[1].cells[0])).toBe("焼成体");
    expect(handoff?.sourceEntityId).toBe(tableRowIdentityOfCell(table.content.rows[1].cells[0]));
    expect(plan.droppedLinks).toBe(0);
  });

  it("切り口の、前のステップにできたものが無い線は、派生元として残るので数えない", () => {
    const doc = note();
    doc.pages[0].blocks[2].children = [];
    const plan = planNoteSplit(doc, "p", "xrd", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.movedPage.provLinks.filter((l) => l.targetNoteId === "p")).toEqual([]);
    expect(plan.fromStepId).toBe("fire");
    expect(plan.lostOrders).toEqual([]);
    expect(plan.droppedLinks).toBe(0);
  });

  it("切り口より下のステップの、順番だけの線は残せないので、題を返す", () => {
    const doc = note({ provLinks: [link("l2", "fire", "mix"), link("l9", "xrd", "weigh")] as any });
    const plan = planNoteSplit(doc, "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.lostOrders).toHaveLength(1);
    expect(plan.lostOrders[0].from).not.toBe("");
    expect(plan.lostOrders[0].to).not.toBe("");
  });

  it("元の文書は変えない", () => {
    const doc = note();
    const before = JSON.stringify(doc);
    planNoteSplit(doc, "p", "fire", newId);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("上にステップが無い・ステップでない・中のブロックは切り口にしない", () => {
    expect(planNoteSplit(note(), "p", "weigh", newId)).toEqual({ ok: false, reason: "not-a-cut" });
    expect(planNoteSplit(note(), "p", "fire-in", newId)).toEqual({ ok: false, reason: "not-a-cut" });
    expect(planNoteSplit(note(), "p", "nope", newId)).toEqual({ ok: false, reason: "not-a-cut" });
  });

  it("残る側が移る側から受け取っているときは分けない", () => {
    const doc = note({ provLinks: [link("l2", "fire", "mix"), link("back", "weigh", "xrd")] as any });
    expect(planNoteSplit(doc, "p", "fire", newId)).toEqual({ ok: false, reason: "receives-from-below" });
  });

  it("境目をまたぐ、受け渡し以外の線は外して数える", () => {
    const doc = note({
      provLinks: [link("l2", "fire", "mix"), { ...link("u", "fire-in", "mix-out"), type: "used" }] as any,
      knowledgeLinks: [{ ...link("k", "xrd-body", "weigh"), type: "reference", layer: "knowledge" }] as any,
    });
    const plan = planNoteSplit(doc, "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.droppedLinks).toBe(2);
    expect(plan.kept.pages[0].provLinks).toEqual([]);
    expect(plan.movedPage.knowledgeLinks).toEqual([]);
  });

  it("ほかのノートから受け取っている線は、持っているステップの側へ付いていく", () => {
    const doc = note({
      provLinks: [link("ext", "fire", "s9", { targetNoteId: "other" }), link("ext2", "mix", "s8", { targetNoteId: "other" })] as any,
    });
    const plan = planNoteSplit(doc, "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.movedPage.provLinks.map((l) => l.id)).toEqual(["ext"]);
    expect(plan.kept.pages[0].provLinks.map((l) => l.id)).toEqual(["ext2"]);
  });

  it("上の計算を読む計算ブロックを数える", () => {
    const calc = (id: string) => ({ id, type: "calc", props: { scope: "note", source: "x = 1" } });
    const doc = note();
    doc.pages[0].blocks[0].children.push(calc("c1"));
    doc.pages[0].blocks[3].children.push(calc("c2"));
    const plan = planNoteSplit(doc, "p", "fire", newId);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.calcAtRisk).toBe(1);
  });
});
