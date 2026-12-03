// recordRevision に voiceInputs が渡されたとき、summary.voiceInputs に残ることを検証する。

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

describe("recordRevision + voiceInputs", () => {
  it("voiceInputs が summary に入る", async () => {
    const doc = await recordRevision(makeDoc(), null, "human_edit", {
      voiceInputs: [{ blockId: "b1", via: "live", spokenAt: "2026-12-03T01:00:00.000Z", tidiedByAi: true }],
    });
    expect(doc.documentProvenance!.revisions[0].summary.voiceInputs).toEqual([
      { blockId: "b1", via: "live", spokenAt: "2026-12-03T01:00:00.000Z", tidiedByAi: true },
    ]);
  });

  it("未指定・空配列なら summary に voiceInputs を持たない（旧データと同形）", async () => {
    const a = await recordRevision(makeDoc(), null, "human_edit");
    expect("voiceInputs" in a.documentProvenance!.revisions[0].summary).toBe(false);
    const b = await recordRevision(makeDoc(), null, "human_edit", { voiceInputs: [] });
    expect("voiceInputs" in b.documentProvenance!.revisions[0].summary).toBe(false);
  });

  it("差分が空でも voiceInputs があれば記録する。無ければ従来どおり記録しない", async () => {
    const base = makeDoc();
    const same = structuredClone(base.pages[0]);
    const skipped = await recordRevision(base, same, "human_edit");
    expect(skipped.documentProvenance).toBeUndefined();
    const recorded = await recordRevision(base, same, "human_edit", {
      voiceInputs: [{ blockId: "b1", via: "recording", offsetMs: 5000, sourceFileId: "f1" }],
    });
    expect(recorded.documentProvenance!.revisions).toHaveLength(1);
    expect(recorded.documentProvenance!.revisions[0].summary.voiceInputs?.[0].sourceFileId).toBe("f1");
  });

  it("古い版が voiceInputs を知らなくても、既存リビジョンの summary はそのまま残る", async () => {
    const first = await recordRevision(makeDoc(), null, "human_edit", {
      voiceInputs: [{ blockId: "b1", via: "live" }],
    });
    // 次の保存（voiceInputs を知らない版の呼び出しと同じ）。既存の記録は丸ごと引き継がれる
    const edited = structuredClone(first);
    edited.pages[0].blocks.push({ id: "b2", type: "paragraph", content: [{ type: "text", text: "x" }] });
    const second = await recordRevision(edited, first.pages[0], "human_edit");
    expect(second.documentProvenance!.revisions[0].summary.voiceInputs).toEqual([{ blockId: "b1", via: "live" }]);
  });
});
