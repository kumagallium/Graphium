import { describe, it, expect } from "vitest";
import { buildDocumentProvenanceBundle } from "./prov-output";
import type { DocumentProvenance } from "./types";

const base = {
  blocksAdded: 2, blocksRemoved: 0, blocksModified: 0, labelsChanged: [],
  provLinksAdded: 0, provLinksRemoved: 0, knowledgeLinksAdded: 0, knowledgeLinksRemoved: 0,
};

function prov(voiceInputs?: NonNullable<DocumentProvenance["revisions"][number]["summary"]["voiceInputs"]>): DocumentProvenance {
  return {
    agents: [{ id: "agent_human", type: "human", label: "user" }],
    activities: [
      { id: "edit_001", type: "human_edit", startedAt: "2026-12-03T10:05:00Z", endedAt: "2026-12-03T10:05:00Z", wasAssociatedWith: "agent_human" },
    ],
    revisions: [
      { id: "rev_001", savedAt: "2026-12-03T10:05:00Z", summary: { ...base, ...(voiceInputs ? { voiceInputs } : {}) }, contentHash: "h", wasGeneratedBy: "edit_001" },
    ],
  };
}

describe("buildDocumentProvenanceBundle + voiceInputs", () => {
  it("リビジョンに、声で入った段落の数と段落ごとの記録を出す", () => {
    const bundle = buildDocumentProvenanceBundle(
      prov([
        { blockId: "b1", via: "live", spokenAt: "2026-12-03T10:01:00Z", tidiedByAi: true },
        { blockId: "b2", via: "recording", offsetMs: 5000, sourceFileId: "f1" },
      ]),
    )!;
    const node = bundle["@graph"].find((n) => n["@id"] === "rev_001")!;
    expect(node["graphium:voiceInputCount"]).toBe(2);
    expect(node["graphium:voiceInputs"]).toEqual([
      { "graphium:blockId": "b1", "graphium:via": "live", "graphium:spokenAt": "2026-12-03T10:01:00Z", "graphium:tidiedByAi": true },
      { "graphium:blockId": "b2", "graphium:via": "recording", "graphium:offsetMs": 5000, "graphium:sourceFileId": "f1" },
    ]);
  });

  it("声の入力が無ければ属性を出さない（旧データと同形）", () => {
    const node = buildDocumentProvenanceBundle(prov())!["@graph"].find((n) => n["@id"] === "rev_001")!;
    expect("graphium:voiceInputCount" in node).toBe(false);
    expect("graphium:voiceInputs" in node).toBe(false);
  });
});
