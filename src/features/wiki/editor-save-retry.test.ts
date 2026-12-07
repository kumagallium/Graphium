import { describe, expect, it } from "vitest";
import { withWikiMetaSavedMeanwhile } from "./editor-save-retry";
import type { GraphiumDocument } from "../../lib/document-types";

function doc(over: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 6,
    title: "トピック",
    source: "ai",
    wikiMeta: { kind: "topic", derivedFromNotes: [], derivedFromChats: [] },
    pages: [{ id: "p1", title: "Main", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
    ...over,
  } as unknown as GraphiumDocument;
}

describe("withWikiMetaSavedMeanwhile", () => {
  it("エディタが前の wikiMeta を持ったままで、保存先が進んでいたら、進んだほうを採る（ほかは渡された文書のまま）", () => {
    const before = doc();
    const editor = { ...before, pages: [...before.pages], futureField: 1 } as unknown as GraphiumDocument;
    const saved = { ...before, wikiMeta: { ...before.wikiMeta!, topicType: "method" } } as GraphiumDocument;
    const next = withWikiMetaSavedMeanwhile(editor, [before.wikiMeta!], saved);
    expect(next.wikiMeta).toBe(saved.wikiMeta);
    expect(next.pages).toBe(editor.pages);
    expect((next as unknown as { futureField: number }).futureField).toBe(1);
    // 渡された文書は書き換えない
    expect(editor.wikiMeta).toBe(before.wikiMeta);
  });

  it("保存先の wikiMeta が進んでいなければ、そのまま返す", () => {
    const before = doc();
    const editor = { ...before, pages: [...before.pages] };
    expect(withWikiMetaSavedMeanwhile(editor, [before.wikiMeta!], { ...before, title: "別の題" })).toBe(editor);
  });

  it("エディタの wikiMeta がもう前のものでなければ、そのまま返す（エディタの持つほうを書く）", () => {
    const before = doc();
    const followed = { ...before.wikiMeta!, topicType: "method" } as GraphiumDocument["wikiMeta"];
    const editor = { ...before, wikiMeta: followed };
    const saved = { ...before, wikiMeta: { ...before.wikiMeta!, topicType: "material" } } as GraphiumDocument;
    expect(withWikiMetaSavedMeanwhile(editor, [before.wikiMeta!], saved)).toBe(editor);
  });

  it("保存先に文書が無い・控えた wikiMeta が無いなら、そのまま返す", () => {
    const before = doc();
    const editor = { ...before };
    expect(withWikiMetaSavedMeanwhile(editor, [before.wikiMeta!], undefined)).toBe(editor);
    expect(withWikiMetaSavedMeanwhile(editor, [], { ...before, wikiMeta: { ...before.wikiMeta! } })).toBe(editor);
  });

  it("続けて戻したとき、エディタがどの時点の wikiMeta を持っていても、保存先の進んだほうを採る", () => {
    const m0 = doc().wikiMeta!;
    const m1 = { ...m0, topicType: "method" } as NonNullable<GraphiumDocument["wikiMeta"]>;
    const m2 = { ...m0, topicType: "material" } as NonNullable<GraphiumDocument["wikiMeta"]>;
    const saved = doc({ wikiMeta: m2 });
    expect(withWikiMetaSavedMeanwhile(doc({ wikiMeta: m0 }), [m0, m1], saved).wikiMeta).toBe(m2);
    expect(withWikiMetaSavedMeanwhile(doc({ wikiMeta: m1 }), [m0, m1], saved).wikiMeta).toBe(m2);
    const followed = doc({ wikiMeta: m2 });
    expect(withWikiMetaSavedMeanwhile(followed, [m0, m1], saved)).toBe(followed);
  });
});
