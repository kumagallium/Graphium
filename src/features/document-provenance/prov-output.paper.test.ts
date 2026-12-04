import { describe, it, expect } from "vitest";
import { buildDocumentProvenanceBundle } from "./prov-output";
import type { DocumentProvenance, PaperInputRecord } from "./types";

const base = {
  blocksAdded: 2, blocksRemoved: 0, blocksModified: 0, labelsChanged: [],
  provLinksAdded: 0, provLinksRemoved: 0, knowledgeLinksAdded: 0, knowledgeLinksRemoved: 0,
};

function prov(paperInputs?: PaperInputRecord[]): DocumentProvenance {
  return {
    agents: [{ id: "agent_human", type: "human", label: "user" }],
    activities: [
      { id: "edit_001", type: "human_edit", startedAt: "2026-12-03T10:05:00Z", endedAt: "2026-12-03T10:05:00Z", wasAssociatedWith: "agent_human" },
    ],
    revisions: [
      { id: "rev_001", savedAt: "2026-12-03T10:05:00Z", summary: { ...base, ...(paperInputs ? { paperInputs } : {}) }, contentHash: "h", wasGeneratedBy: "edit_001" },
    ],
  };
}

describe("buildDocumentProvenanceBundle + paperInputs", () => {
  it("紙から入った段落の数と段落ごとの記録を出す", () => {
    const bundle = buildDocumentProvenanceBundle(
      prov([{ blockId: "b1", sourceFileId: "f1", model: "m1", edited: true }, { blockId: "b2" }]),
    )!;
    const node = bundle["@graph"].find((n) => n["@id"] === "rev_001")!;
    expect(node["graphium:paperInputCount"]).toBe(2);
    expect(node["graphium:paperInputs"]).toEqual([
      { "graphium:blockId": "b1", "graphium:sourceFileId": "f1", "graphium:model": "m1", "graphium:edited": true },
      { "graphium:blockId": "b2" },
    ]);
  });

  it("紙の入力が無ければ属性を出さない", () => {
    const node = buildDocumentProvenanceBundle(prov())!["@graph"].find((n) => n["@id"] === "rev_001")!;
    expect("graphium:paperInputCount" in node).toBe(false);
    expect("graphium:paperInputs" in node).toBe(false);
  });
});

describe("paperInputs の cell", () => {
  it("表のセルに入れた記録は cell（行・列）を出す。無ければ出さない", () => {
    const bundle = buildDocumentProvenanceBundle(prov([{ blockId: "t", cell: { row: 2, col: 3 } }, { blockId: "p" }]))!;
    const node = bundle["@graph"].find((n) => n["@id"] === "rev_001")!;
    expect(node["graphium:paperInputCount"]).toBe(2);
    expect(node["graphium:paperInputs"]).toEqual([
      { "graphium:blockId": "t", "graphium:cell": { "graphium:row": 2, "graphium:col": 3 } },
      { "graphium:blockId": "p" },
    ]);
  });
});
