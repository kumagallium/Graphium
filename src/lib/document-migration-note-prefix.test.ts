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

  it("本文の正本の引用も同じ形にし、本文の文字は変えない。2 回通しても同じ", () => {
    const make = () => ({
      version: 6,
      title: "回答",
      wikiMeta: {
        kind: "answer",
        derivedFromNotes: ["note:n1"],
        topicMarkdown: "note: はそのまま [[source:note:n1|一節 note:x]][[source:pdf:p1]]",
        sourceCheck: { entries: [{ sourceId: "note:n1" }] },
      },
      pages: [{ blocks: [] }],
    }) as any;
    const once = migrateToLatest(make());
    expect(once.wikiMeta?.topicMarkdown).toBe("note: はそのまま [[source:n1|一節 note:x]][[source:pdf:p1]]");
    expect(once.wikiMeta?.sourceCheck?.entries[0].sourceId).toBe("n1");
    expect(once.wikiMeta?.derivedFromNotes).toEqual(["n1"]);
    expect(migrateToLatest(structuredClone(once))).toEqual(once);
  });
});
