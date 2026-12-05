// recordRevision に paperInputs が渡されたとき、summary.paperInputs に残ることを検証する。

import { describe, it, expect } from "vitest";
import { recordRevision } from "./tracker";
import type { GraphiumDocument } from "../../lib/document-types";

function makeDoc(): GraphiumDocument {
  return {
    version: 5,
    title: "t",
    pages: [
      {
        id: "p1",
        title: "t",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "hello" }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
  };
}

describe("recordRevision + paperInputs", () => {
  it("paperInputs が summary に入る", async () => {
    const doc = await recordRevision(makeDoc(), null, "human_edit", {
      paperInputs: [{ blockId: "b1", sourceFileId: "f1", model: "m1", edited: true }],
    });
    expect(doc.documentProvenance!.revisions[0].summary.paperInputs).toEqual([
      { blockId: "b1", sourceFileId: "f1", model: "m1", edited: true },
    ]);
  });

  it("未指定・空配列なら summary に paperInputs を持たない", async () => {
    const a = await recordRevision(makeDoc(), null, "human_edit");
    expect("paperInputs" in a.documentProvenance!.revisions[0].summary).toBe(false);
    const b = await recordRevision(makeDoc(), null, "human_edit", { paperInputs: [] });
    expect("paperInputs" in b.documentProvenance!.revisions[0].summary).toBe(false);
  });

  it("差分が空でも paperInputs があれば記録する。無ければ記録しない", async () => {
    const base = await recordRevision(makeDoc(), null, "human_edit");
    const page = base.pages[0];
    const skipped = await recordRevision(base, page, "human_edit");
    expect(skipped.documentProvenance!.revisions).toHaveLength(1);
    const recorded = await recordRevision(base, page, "human_edit", { paperInputs: [{ blockId: "b1" }] });
    expect(recorded.documentProvenance!.revisions).toHaveLength(2);
    expect(recorded.documentProvenance!.revisions[1].summary.paperInputs).toEqual([{ blockId: "b1" }]);
  });
});
