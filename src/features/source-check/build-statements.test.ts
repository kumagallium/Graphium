import { describe, expect, it } from "vitest";
import { buildSourceCheckStatements, type SourceCheckTarget } from "./build-statements";
import type { GraphiumDocument } from "../../lib/document-types";

function claimDoc(id: string, title: string, derivedFromNotes: string[], sessionId?: string): SourceCheckTarget {
  const doc: GraphiumDocument = {
    version: 2,
    title,
    pages: [
      { id: "p1", title: "Main", blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "本文" }] }], labels: {}, provLinks: [], knowledgeLinks: [] },
    ],
    wikiMeta: {
      kind: "claim",
      derivedFromNotes,
      derivedFromChats: [],
      generatedAt: "2026-01-01T00:00:00Z",
      generatedBy: { model: "m", version: "1.0.0" },
    },
    generatedBy: sessionId ? { agent: "ai", sessionId } : undefined,
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
  return { docId: id, doc };
}

function topicDoc(id: string, title: string, blocks: any[], knowledgeLinks: any[], derivedFromClaims: string[]): SourceCheckTarget {
  const doc: GraphiumDocument = {
    version: 2,
    title,
    pages: [{ id: "p1", title: "Main", blocks, labels: {}, provLinks: [], knowledgeLinks }],
    wikiMeta: {
      kind: "topic",
      derivedFromNotes: [],
      derivedFromChats: [],
      derivedFromClaims,
      generatedAt: "2026-01-01T00:00:00Z",
      generatedBy: { model: "m", version: "1.0.0" },
    },
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
  return { docId: id, doc };
}

describe("buildSourceCheckStatements", () => {
  it("知見は文 1 つ（sourceIds = derivedFromNotes）", () => {
    const out = buildSourceCheckStatements([claimDoc("c1", "知見1", ["note-a", "note-b"])]);
    expect(out).toEqual([
      { id: "c1", docId: "c1", title: "知見1", body: "本文", hashBody: "本文", sourceIds: ["note-a", "note-b"] },
    ]);
  });

  it("知見の body は AI に渡す本文（上付き・数式を保つ）、hashBody は v1 固定の指紋", () => {
    const target = claimDoc("c1", "知見1", ["note-a"]);
    target.doc.pages[0].blocks = [
      {
        id: "b1",
        type: "paragraph",
        content: [
          { type: "text", text: "H", styles: {} },
          { type: "text", text: "2", styles: { subscript: true } },
          { type: "text", text: "O の ", styles: {} },
          { type: "inlineMath", props: { latex: "\\rho" } },
        ],
      },
    ] as any;
    const [statement] = buildSourceCheckStatements([target]);
    expect(statement.body).toBe("H<sub>2</sub>O の $\\rho$");
    // 照合済みの知見が「本文が変わった」扱いにならないよう、指紋は以前と同じ抽出のまま
    expect(statement.hashBody).toBe("H2O の ");
  });

  it("ai-answer 由来の知見は knownMissingReason: ai-answer を持つ（sourceIds は保持する）", () => {
    const out = buildSourceCheckStatements([
      claimDoc("c1", "AI回答からの知見", ["note-a"], "verb-suggestion-2026-01-01T00:00:00.000Z"),
    ]);
    expect(out).toEqual([
      { id: "c1", docId: "c1", title: "AI回答からの知見", body: "本文", hashBody: "本文", sourceIds: ["note-a"], knownMissingReason: "ai-answer" },
    ]);
  });

  it("トピックは引用を持つブロックごとに文を分け、出典に claim: プレフィックスを付ける", () => {
    const blocks = [
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "要点1 " }, { type: "text", text: "@🤖 知見A", styles: { textColor: "blue" } }] },
    ];
    const links = [{ id: "l1", sourceBlockId: "b1", targetBlockId: "", targetNoteId: "claim-a", type: "reference", layer: "knowledge", createdBy: "ai" }];
    const out = buildSourceCheckStatements([topicDoc("topic-1", "トピック1", blocks, links, ["claim-a"])]);
    expect(out).toEqual([
      {
        id: "topic-1#b1",
        docId: "topic-1",
        title: "トピック1",
        body: "要点1",
        // hashBody（claimHash 用）はドキュメント全体のプレーンテキストで、引用も含む
        // （claimHashBody は引用を除去しない — text/hashBody で基準を変えない）
        hashBody: "要点1 @🤖 知見A",
        sourceIds: ["claim:claim-a"],
        statement: "要点1",
        statementBlockId: "b1",
      },
    ]);
  });

  it("引用を持つブロックが無いトピックは sourceIds が空の文 1 つになる（not-recorded に倒れる）", () => {
    const blocks = [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "定義の説明。" }] }];
    const out = buildSourceCheckStatements([topicDoc("topic-1", "トピック1", blocks, [], [])]);
    expect(out).toEqual([
      { id: "topic-1", docId: "topic-1", title: "トピック1", body: "定義の説明。", hashBody: "定義の説明。", sourceIds: [] },
    ]);
  });

  it("旧形式の要約（topicMarkdown なし）と atom は無視する", () => {
    const legacySummary = claimDoc("s1", "サマリ", []);
    legacySummary.doc.wikiMeta!.kind = "summary";
    expect(buildSourceCheckStatements([legacySummary])).toEqual([]);
    const atom = claimDoc("a1", "洞察", []);
    atom.doc.wikiMeta!.kind = "atom";
    expect(buildSourceCheckStatements([atom])).toEqual([]);
  });

  it("資料の要約ページ（summary・topicMarkdown あり）はトピックと同じ 1 段照合の対象になる", () => {
    const doc: GraphiumDocument = {
      version: 2,
      title: "論文 A",
      pages: [{ id: "p1", title: "Main", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
      wikiMeta: {
        kind: "summary",
        derivedFromNotes: ["pdf:a"],
        derivedFromChats: [],
        derivedFromClaims: [],
        topicMarkdown: "## 結果・主張\n水は 100 ℃ で沸騰する。[[source:pdf:a]]",
        generatedAt: "2026-10-01T00:00:00Z",
        generatedBy: { model: "m", version: "1.0.0" },
      },
      createdAt: "2026-10-01T00:00:00Z",
      modifiedAt: "2026-10-01T00:00:00Z",
    } as GraphiumDocument;
    const statements = buildSourceCheckStatements([{ docId: "s1", doc }]);
    expect(statements).toHaveLength(1);
    expect(statements[0].sourceIds).toEqual(["pdf:a"]);
  });

  it("新形式トピック（topicMarkdown あり）は資料 id をそのまま sourceIds にする（1 段照合）", () => {
    const doc: GraphiumDocument = {
      version: 2,
      title: "新形式トピック",
      pages: [{ id: "p1", title: "Main", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
      wikiMeta: {
        kind: "topic",
        derivedFromNotes: ["note-a"],
        derivedFromChats: [],
        derivedFromClaims: [],
        topicMarkdown: "## 要点\nXRD パターンが取得された。[[source:note-a]]",
        generatedAt: "2026-09-01T00:00:00Z",
        generatedBy: { model: "m", version: "1.0.0" },
      },
      createdAt: "2026-09-01T00:00:00Z",
      modifiedAt: "2026-09-01T00:00:00Z",
    } as GraphiumDocument;
    const out = buildSourceCheckStatements([{ docId: "topic-1", doc }]);
    expect(out).toHaveLength(1);
    expect(out[0].sourceIds).toEqual(["note-a"]);
    expect(out[0].statement).toBe("XRD パターンが取得された。");
  });

  it("answer（回答ページ）も topic と同じ 1 段照合の文を取り出せる", () => {
    const doc: GraphiumDocument = {
      version: 2,
      title: "この現象はなぜ起きますか？",
      pages: [{ id: "p1", title: "Main", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
      wikiMeta: {
        kind: "answer",
        derivedFromNotes: ["note-a"],
        derivedFromChats: [],
        derivedFromClaims: [],
        topicMarkdown: "## 回答\n温度差により生じる。[[source:note-a]]",
        generatedAt: "2026-09-18T00:00:00Z",
        generatedBy: { model: "m", version: "1.0.0" },
      },
      createdAt: "2026-09-18T00:00:00Z",
      modifiedAt: "2026-09-18T00:00:00Z",
    } as GraphiumDocument;
    const out = buildSourceCheckStatements([{ docId: "answer-1", doc }]);
    expect(out).toHaveLength(1);
    expect(out[0].sourceIds).toEqual(["note-a"]);
    expect(out[0].statement).toBe("温度差により生じる。");
  });
});

describe("buildSourceCheckStatements（文が非常に多いトピック）", () => {
  it("出典つきの行が 20 万あっても例外にならない", () => {
    const target = topicDoc("t", "話題", [], [], []);
    target.doc.wikiMeta!.topicMarkdown = Array.from({ length: 200_000 }, (_, i) => `文 ${i} [[source:n1]]`).join("\n");
    const t = performance.now();
    const out = buildSourceCheckStatements([target]);
    expect(performance.now() - t).toBeLessThan(15_000);
    expect(out).toHaveLength(200_000);
    expect(out[199_999].statement).toBe("文 199999");
  }, 60_000);
});
