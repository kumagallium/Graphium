import { describe, expect, it } from "vitest";
import { migrateToLatest } from "./document-migration";

describe("note: 付きで保存された出典", () => {
  it("ナレッジの出典とリンクは、裸の id で読む", () => {
    const doc = migrateToLatest({
      version: 6,
      title: "回答",
      wikiMeta: { kind: "answer", derivedFromNotes: ["note:n1", "pdf:p1"] },
      pages: [{ blocks: [], knowledgeLinks: [{ targetNoteId: "note:n1" }, { targetNoteId: "pdf:p1" }] }],
    } as any);
    expect(doc.wikiMeta?.derivedFromNotes).toEqual(["n1", "pdf:p1"]);
    expect(doc.pages[0].knowledgeLinks?.map((l) => l.targetNoteId)).toEqual(["n1", "pdf:p1"]);
  });
});
