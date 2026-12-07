import { describe, expect, it } from "vitest";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import type { Relation } from "../../lib/prov-types";
import { buildIndexEntry, type NoteIndexEntry } from "../navigation/index-file";
import { collectSourceAssetFileIdsFromDoc } from "../asset-browser/media-index";
import { upstreamOf, type LineageEdge } from "../prov-graph/lineage";
import type { ProvGraphReader } from "../prov-graph/reader";
import { extractNoteRelations } from "./extract-note-relations";

// テストの題材はすべて作り話（パン作り）

const NOTE = "note-bread";

function page(over: Record<string, unknown> = {}): GraphiumPage {
  return {
    id: "p",
    title: "ページ",
    blocks: [],
    labels: {},
    provLinks: [],
    knowledgeLinks: [],
    ...over,
  } as unknown as GraphiumPage;
}

function makeDoc(over: Record<string, unknown> = {}, pages: GraphiumPage[] = [page()]): GraphiumDocument {
  return {
    version: 6,
    title: "ライ麦パンの記録",
    pages,
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-02T00:00:00.000Z",
    ...over,
  } as unknown as GraphiumDocument;
}

const bySite = (rels: Relation[], site: string) => rels.filter((r) => r.site === site);

describe("extractNoteRelations: 欄ごとの取り出し", () => {
  it("doc.derivedFromNoteId: 派生元ノート（ブロック ID は attrs）", () => {
    const rels = extractNoteRelations(NOTE, makeDoc({ derivedFromNoteId: "n-base", derivedFromBlockId: "b-1" }));
    expect(rels).toEqual([
      {
        type: "derivedFrom",
        from: { kind: "note", id: NOTE },
        to: { kind: "note", id: "n-base" },
        site: "doc.derivedFromNoteId",
        ordinal: 0,
        attrs: { blockId: "b-1" },
      },
    ]);
  });

  it("doc.templateFrom: 共有 > 個人 > 公式の順で選ぶ。共有だけ境界をまたぐ", () => {
    const shared = extractNoteRelations(
      NOTE,
      makeDoc({
        templateFrom: { sharedId: "s1", hash: "h1", userTemplateId: "u1", officialTemplateId: "o1", title: "生地の型", usedAt: "2026-02-01" },
      }),
    );
    expect(shared).toHaveLength(1);
    expect(shared[0]).toMatchObject({
      type: "fromTemplate",
      to: { kind: "template", id: "s1", templateKind: "shared" },
      site: "doc.templateFrom",
      crossesBoundary: true,
      attrs: { title: "生地の型", usedAt: "2026-02-01", hash: "h1" },
    });
    const user = extractNoteRelations(NOTE, makeDoc({ templateFrom: { userTemplateId: "u1", officialTemplateId: "o1", title: "t", usedAt: "x" } }));
    expect(user[0].to).toEqual({ kind: "template", id: "u1", templateKind: "user" });
    expect(user[0].crossesBoundary).toBeUndefined();
    const official = extractNoteRelations(NOTE, makeDoc({ templateFrom: { officialTemplateId: "plan", title: "t", usedAt: "x" } }));
    expect(official[0].to).toEqual({ kind: "template", id: "plan", templateKind: "official" });
    // どの ID も無ければ出さない
    expect(extractNoteRelations(NOTE, makeDoc({ templateFrom: { title: "t", usedAt: "x" } }))).toEqual([]);
  });

  it("doc.forkedFrom / doc.importSource / doc.sharedRef: 境界をまたぐ", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        forkedFrom: { sharedId: "sh-9", hash: "hh", authorName: "パン職人", authorEmail: "baker@example.com", forkedAt: "2026-03-01" },
        importSource: { path: "recipes/rye.md", contentHash: "sha256:aaa", importedAt: "2026-03-02" },
        sharedRef: { id: "sh-10", type: "note", sharedAt: "2026-03-03", hash: "h10" },
      }),
    );
    expect(bySite(rels, "doc.forkedFrom")[0]).toMatchObject({
      type: "forkedFrom",
      to: { kind: "shared", id: "sh-9" },
      crossesBoundary: true,
      attrs: { hash: "hh", forkedAt: "2026-03-01" },
    });
    // 作者の名前・メールは関係に流さない
    expect(bySite(rels, "doc.forkedFrom")[0].attrs).toEqual({ hash: "hh", forkedAt: "2026-03-01" });
    expect(bySite(rels, "doc.importSource")[0]).toMatchObject({
      type: "importedFrom",
      to: { kind: "import", contentHash: "sha256:aaa" },
      crossesBoundary: true,
      attrs: { path: "recipes/rye.md", importedAt: "2026-03-02" },
    });
    expect(bySite(rels, "doc.sharedRef")[0]).toMatchObject({
      type: "sharedAs",
      to: { kind: "shared", id: "sh-10" },
      crossesBoundary: true,
      attrs: { hash: "h10", sharedAt: "2026-03-03", entryType: "note" },
    });
  });

  it("元資料の 4 欄は site を分け、primarySource として出る", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        sourceUrl: "https://example.com/rye",
        sourceTitle: "ライ麦の本",
        sourcePdfFileId: "pdf-1",
        sourcePdfName: "rye.pdf",
        sourceDocumentFileId: "doc-1",
        sourceDocumentName: "rye.docx",
        sourceTextFileId: "txt-1",
      }),
    );
    expect(rels.map((r) => [r.site, r.type, r.to])).toEqual([
      ["doc.sourceUrl", "primarySource", { kind: "external", url: "https://example.com/rye" }],
      ["doc.sourcePdfFileId", "primarySource", { kind: "asset", id: "pdf-1", assetKind: "pdf" }],
      ["doc.sourceDocumentFileId", "primarySource", { kind: "asset", id: "doc-1", assetKind: "document" }],
      ["doc.sourceTextFileId", "primarySource", { kind: "asset", id: "txt-1", assetKind: "text" }],
    ]);
    expect(rels[0].attrs).toEqual({ sourceTitle: "ライ麦の本" });
    expect(rels[1].attrs).toEqual({ sourcePdfName: "rye.pdf" });
    expect(rels[2].attrs).toEqual({ sourceDocumentName: "rye.docx" });
  });

  it("doc.citedAssetFileIds: url: は external（rawId を残す）、それ以外は asset。重複も畳まない", () => {
    const rels = extractNoteRelations(NOTE, makeDoc({ citedAssetFileIds: ["a1", "url:https://example.com/x", "a1"] }));
    expect(rels.map((r) => [r.type, r.to, r.ordinal])).toEqual([
      ["cites", { kind: "asset", id: "a1" }, 0],
      ["cites", { kind: "external", url: "https://example.com/x" }, 1],
      ["cites", { kind: "asset", id: "a1" }, 2],
    ]);
    expect(rels[1].attrs).toEqual({ rawId: "url:https://example.com/x" });
  });

  it("doc.partOfPlanNoteId / doc.noteContexts", () => {
    const rels = extractNoteRelations(NOTE, makeDoc({ partOfPlanNoteId: "plan-1", noteContexts: ["パン", "パン", "冬"] }));
    expect(bySite(rels, "doc.partOfPlanNoteId")[0]).toMatchObject({ type: "partOfPlan", to: { kind: "note", id: "plan-1" } });
    expect(bySite(rels, "doc.noteContexts").map((r) => [r.type, r.to])).toEqual([
      ["inFolder", { kind: "folder", name: "パン" }],
      ["inFolder", { kind: "folder", name: "パン" }],
      ["inFolder", { kind: "folder", name: "冬" }],
    ]);
  });

  it("doc.noteLinks: sourceBlockId があれば from は block。向きは決めず linkType を残す", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        noteLinks: [
          { targetNoteId: "n-2", sourceBlockId: "b-1", type: "derived_from" },
          { targetNoteId: NOTE, sourceBlockId: "", type: "derived_from" },
        ],
      }),
    );
    expect(rels).toEqual([
      {
        type: "noteLink",
        from: { kind: "block", noteId: NOTE, id: "b-1" },
        to: { kind: "note", id: "n-2" },
        site: "doc.noteLinks",
        ordinal: 0,
        attrs: { linkType: "derived_from" },
      },
      {
        // 自分を指す線も出る。sourceBlockId が空なら from はノート
        type: "noteLink",
        from: { kind: "note", id: NOTE },
        to: { kind: "note", id: NOTE },
        site: "doc.noteLinks",
        ordinal: 1,
        attrs: { linkType: "derived_from" },
      },
    ]);
  });

  it("page.provLinks: 同じノート内・他ノート（crossNote）・他ノートのブロック", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [
        page({
          provLinks: [
            { id: "l1", sourceBlockId: "b-a", targetBlockId: "b-b", type: "used", layer: "prov", createdBy: "human" },
            {
              id: "l2",
              sourceBlockId: "b-a",
              targetBlockId: "b-x",
              targetNoteId: "n-other",
              targetEntityId: "e-1",
              targetNoteTitle: "別のパン",
              targetStepTitle: "捏ねる",
              targetEntityLabel: "生地",
              type: "derived_from",
              layer: "prov",
              createdBy: "ai",
            },
            { id: "l3", sourceBlockId: "b-a", targetBlockId: "", targetNoteId: "n-other2", type: "informed_by", layer: "prov", createdBy: "system" },
          ],
        }),
      ]),
    );
    expect(rels).toHaveLength(3);
    expect(rels[0]).toMatchObject({
      type: "provLink",
      from: { kind: "block", noteId: NOTE, id: "b-a" },
      to: { kind: "block", noteId: NOTE, id: "b-b" },
      site: "page.provLinks",
      pageIndex: 0,
      ordinal: 0,
      by: "human",
      attrs: { linkType: "used", createdBy: "human", targetBlockId: "b-b" },
    });
    expect(rels[0].crossesBoundary).toBeUndefined();
    expect(rels[0].attrs?.crossNote).toBeUndefined();
    expect(rels[1]).toMatchObject({
      to: { kind: "block", noteId: "n-other", id: "b-x" },
      by: "ai",
      attrs: {
        linkType: "derived_from",
        targetEntityId: "e-1",
        targetNoteTitle: "別のパン",
        targetStepTitle: "捏ねる",
        targetEntityLabel: "生地",
        crossNote: true,
      },
    });
    expect(rels[1].crossesBoundary).toBeUndefined();
    // targetBlockId が空なら、相手はノートそのもの
    expect(rels[2].to).toEqual({ kind: "note", id: "n-other2" });
    expect(rels[2].attrs?.crossNote).toBe(true);
  });

  it("page.knowledgeLinks: 接頭辞を見分け、rawId を残す", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [
        page({
          knowledgeLinks: [
            { id: "k1", sourceBlockId: "b-1", targetBlockId: "b-t", targetNoteId: "n-k", targetNoteTitle: "発酵", type: "reference", layer: "knowledge", createdBy: "human" },
            { id: "k2", sourceBlockId: "b-2", targetBlockId: "", targetNoteId: "pdf:f-1", type: "reference", layer: "knowledge", createdBy: "human" },
          ],
        }),
      ]),
    );
    expect(rels[0]).toMatchObject({
      type: "knowledgeLink",
      from: { kind: "block", noteId: NOTE, id: "b-1" },
      to: { kind: "note", id: "n-k" },
      site: "page.knowledgeLinks",
      pageIndex: 0,
      attrs: { linkType: "reference", targetNoteTitle: "発酵", targetBlockId: "b-t" },
    });
    expect(rels[0].attrs?.rawId).toBeUndefined();
    expect(rels[1].to).toEqual({ kind: "asset", id: "f-1", assetKind: "pdf" });
    expect(rels[1].attrs?.rawId).toBe("pdf:f-1");
  });

  it("page.links（古い形）: 欄の形のまま読む", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({ version: 1 }, [page({ provLinks: undefined, knowledgeLinks: undefined, links: [{ id: "o1", sourceBlockId: "b-1", targetBlockId: "b-2", type: "used", extra: 1 }] })]),
    );
    expect(rels).toHaveLength(1);
    expect(rels[0]).toMatchObject({
      type: "legacyLink",
      from: { kind: "block", noteId: NOTE, id: "b-1" },
      to: { kind: "block", noteId: NOTE, id: "b-2" },
      site: "page.links",
      pageIndex: 0,
      attrs: { id: "o1", type: "used", extra: 1 },
    });
  });

  it("行 → ノート: tableMeta と古い indexTables は site で区別し、両方あれば両方読む", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [
        page({
          tableMeta: { t1: { noteLinks: { 配合A: "n-a", 配合B: "n-b" } }, t2: { caption: "空" } },
          indexTables: { t9: { 配合C: "n-c" } },
        }),
      ]),
    );
    expect(rels.map((r) => [r.site, r.from, r.to, r.ordinal])).toEqual([
      ["page.tableMeta.noteLinks", { kind: "row", noteId: NOTE, tableBlockId: "t1", key: "配合A" }, { kind: "note", id: "n-a" }, 0],
      ["page.tableMeta.noteLinks", { kind: "row", noteId: NOTE, tableBlockId: "t1", key: "配合B" }, { kind: "note", id: "n-b" }, 1],
      ["page.indexTables", { kind: "row", noteId: NOTE, tableBlockId: "t9", key: "配合C" }, { kind: "note", id: "n-c" }, 0],
    ]);
    expect(rels.every((r) => r.type === "rowNote" && r.pageIndex === 0)).toBe(true);
  });

  it("page.tableMeta[].source: 取り込み元と絞り込みの元は別の 1 件", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [
        page({
          tableMeta: {
            t1: {
              source: {
                kind: "delimited-file",
                fileName: "oven.csv",
                fileId: "f-copy",
                importedAt: "2026-04-01",
                options: {},
                derivation: { kind: "filter", fromFileId: "f-orig", fromFileName: "oven-all.csv", createdAt: "2026-04-02" },
              },
            },
            t2: { source: { kind: "delimited-file", fileName: "no-id.csv", importedAt: "x", options: {} } },
          },
        }),
      ]),
    );
    expect(rels.map((r) => [r.site, r.type, r.from, r.to])).toEqual([
      ["page.tableMeta.source", "tableSource", { kind: "block", noteId: NOTE, id: "t1" }, { kind: "asset", id: "f-copy" }],
      ["page.tableMeta.source.derivation", "tableSource", { kind: "block", noteId: NOTE, id: "t1" }, { kind: "asset", id: "f-orig" }],
    ]);
    expect(rels[0].attrs).toMatchObject({ fileName: "oven.csv", importedAt: "2026-04-01", sourceKind: "delimited-file" });
    expect(rels[1].attrs).toMatchObject({ fromFileName: "oven-all.csv", createdAt: "2026-04-02" });
  });

  it("page.memoQuotes", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [page({ memoQuotes: { "q-1": { captureId: "cap-1", quotedAt: "2026-05-01", quotedText: "焼き時間をメモ" } } })]),
    );
    expect(rels).toEqual([
      {
        type: "quotesMemo",
        from: { kind: "block", noteId: NOTE, id: "q-1" },
        to: { kind: "memo", id: "cap-1" },
        site: "page.memoQuotes",
        pageIndex: 0,
        ordinal: 0,
        attrs: { quotedAt: "2026-05-01" },
      },
    ]);
  });

  it("wikiMeta の欄", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        source: "ai",
        wikiMeta: {
          kind: "claim",
          derivedFromNotes: ["n-1", "pdf:f-1"],
          derivedFromChats: ["1700000000"],
          derivedFromClaims: ["c-1"],
          citedKnowledgeIds: ["k-1"],
          topicIds: ["t-1", "t-2"],
          conflictsWith: ["x-1"],
          relatedAtoms: [{ atomId: "a-1", relationType: "shares-mechanism", citation: "同じ仕組み" }],
          reconciledWith: ["x-2"],
        },
      }),
    );
    expect(rels.map((r) => [r.site, r.type, r.to])).toEqual([
      ["wikiMeta.derivedFromNotes", "source", { kind: "note", id: "n-1" }],
      ["wikiMeta.derivedFromNotes", "source", { kind: "asset", id: "f-1", assetKind: "pdf" }],
      ["wikiMeta.derivedFromClaims", "abstractedFrom", { kind: "note", id: "c-1" }],
      ["wikiMeta.derivedFromChats", "fromChat", { kind: "chat", id: "1700000000" }],
      ["wikiMeta.citedKnowledgeIds", "citedKnowledge", { kind: "note", id: "k-1" }],
      ["wikiMeta.topicIds", "memberOf", { kind: "note", id: "t-1" }],
      ["wikiMeta.topicIds", "memberOf", { kind: "note", id: "t-2" }],
      ["wikiMeta.conflictsWith", "conflictsWith", { kind: "note", id: "x-1" }],
      ["wikiMeta.relatedAtoms", "relatedTo", { kind: "note", id: "a-1" }],
      ["wikiMeta.reconciledWith", "reconciledWith", { kind: "note", id: "x-2" }],
    ]);
    expect(rels[1].attrs).toEqual({ rawId: "pdf:f-1" });
    expect(rels[8].attrs).toEqual({ relationType: "shares-mechanism", citation: "同じ仕組み" });
  });

  it("documentProvenance: used と paperInputs / voiceInputs", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        documentProvenance: {
          activities: [
            { id: "act-1", type: "wiki_ingest", used: ["n-1", "shared:s-1", "memo:m-1"] },
            { id: "act-2", type: "human_edit" },
          ],
          revisions: [
            {
              id: "rev-1",
              summary: {
                paperInputs: [{ blockId: "b-1", sourceFileId: "img-1" }, { blockId: "b-2" }],
                voiceInputs: [{ blockId: "b-3", via: "recording", sourceFileId: "aud-1" }],
              },
            },
          ],
          agents: [],
        },
      }),
    );
    expect(rels.map((r) => [r.site, r.type, r.from, r.to, r.attrs])).toEqual([
      ["documentProvenance.activities.used", "editUsed", { kind: "note", id: NOTE }, { kind: "note", id: "n-1" }, { activityId: "act-1" }],
      ["documentProvenance.activities.used", "editUsed", { kind: "note", id: NOTE }, { kind: "shared", id: "s-1" }, { activityId: "act-1", rawId: "shared:s-1" }],
      ["documentProvenance.activities.used", "editUsed", { kind: "note", id: NOTE }, { kind: "memo", id: "m-1" }, { activityId: "act-1", rawId: "memo:m-1" }],
      ["documentProvenance.revisions.paperInputs", "editInput", { kind: "note", id: NOTE }, { kind: "asset", id: "img-1" }, { revisionId: "rev-1", inputKind: "paper", blockId: "b-1" }],
      ["documentProvenance.revisions.voiceInputs", "editInput", { kind: "note", id: NOTE }, { kind: "asset", id: "aud-1" }, { revisionId: "rev-1", inputKind: "voice", blockId: "b-3" }],
    ]);
  });
});

describe("extractNoteRelations: 決まりごと", () => {
  it("2 ページ目の欄は pageIndex: 1 で出る。ordinal は（site, pageIndex）ごと", () => {
    const link = (t: string) => ({ id: t, sourceBlockId: "b", targetBlockId: "", targetNoteId: t, type: "reference", layer: "knowledge", createdBy: "human" });
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [page({ knowledgeLinks: [link("n-1")] }), page({ knowledgeLinks: [link("n-2"), link("n-3")] })]),
    );
    expect(rels.map((r) => [r.to, r.pageIndex, r.ordinal])).toEqual([
      [{ kind: "note", id: "n-1" }, 0, 0],
      [{ kind: "note", id: "n-2" }, 1, 0],
      [{ kind: "note", id: "n-3" }, 1, 1],
    ]);
  });

  it("出力の順は site 順 → ページ順 → 保存順", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({ derivedFromNoteId: "n-d", noteLinks: [{ targetNoteId: "n-l", sourceBlockId: "", type: "derived_from" }], wikiMeta: { kind: "claim", topicIds: ["t"] } }, [
        page({ provLinks: [{ sourceBlockId: "a", targetBlockId: "b", type: "used" }] }),
      ]),
    );
    expect(rels.map((r) => r.site)).toEqual(["doc.derivedFromNoteId", "doc.noteLinks", "page.provLinks", "wikiMeta.topicIds"]);
  });

  it("重複を畳まず、自分を指す線も出し、相手の存在は見ない", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({ derivedFromNoteId: NOTE, wikiMeta: { kind: "topic", derivedFromNotes: ["n-1", "n-1", NOTE] } }),
    );
    expect(rels.filter((r) => r.type === "source")).toHaveLength(3);
    expect(rels[0].to).toEqual({ kind: "note", id: NOTE });
  });

  it("接頭辞 9 種", () => {
    const ids = ["pdf:a", "url:https://example.com/p", "document:b", "chat:123", "memo:m", "conversation:conv-claude-code-s1", "shared:sh", "data:d", "image:i"];
    const rels = extractNoteRelations(NOTE, makeDoc({ wikiMeta: { kind: "topic", derivedFromNotes: ids } }));
    expect(rels.map((r) => r.to)).toEqual([
      { kind: "asset", id: "a", assetKind: "pdf" },
      { kind: "external", url: "https://example.com/p" },
      { kind: "asset", id: "b", assetKind: "document" },
      { kind: "chat", id: "123" },
      { kind: "memo", id: "m" },
      { kind: "asset", id: "conv-claude-code-s1", assetKind: "conversation" },
      { kind: "shared", id: "sh" },
      { kind: "asset", id: "d", assetKind: "data" },
      { kind: "asset", id: "i", assetKind: "image" },
    ]);
    expect(rels.map((r) => r.attrs?.rawId)).toEqual(ids);
  });

  it("知らない接頭辞はノートの ID として、接頭辞だけで中身が空のものは unknown で残す。空文字・文字列でない値は飛ばす", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        wikiMeta: { kind: "topic", derivedFromNotes: ["foo:bar", "pdf:", "", null, 7, { a: 1 }, "n-ok"] },
        citedAssetFileIds: ["", 5, null, "a-ok"],
        noteContexts: ["", 3, "パン"],
        derivedFromNoteId: "",
        sourceUrl: 42,
      }),
    );
    expect(rels.map((r) => r.to)).toEqual([
      { kind: "asset", id: "a-ok" },
      { kind: "folder", name: "パン" },
      { kind: "note", id: "foo:bar" },
      { kind: "unknown", raw: "pdf:" },
      { kind: "note", id: "n-ok" },
    ]);
  });

  it("壊れた形でも例外を投げない", () => {
    const broken: unknown[] = [
      null,
      undefined,
      "文字列",
      {},
      { pages: null },
      { pages: [null, 1, "x", { provLinks: "no", knowledgeLinks: { a: 1 }, tableMeta: [1], indexTables: "t", memoQuotes: null, links: 5 }] },
      { pages: [{ tableMeta: { t: null }, indexTables: { t: 3 }, memoQuotes: { q: "x" } }] },
      { noteLinks: "x", noteContexts: 3, citedAssetFileIds: { a: 1 }, templateFrom: "x", forkedFrom: [], importSource: null, sharedRef: 5 },
      { noteLinks: [null, 1, { targetNoteId: 1 }], wikiMeta: { derivedFromNotes: "x", relatedAtoms: [null, 3, { atomId: 5 }], topicIds: { a: 1 } } },
      { wikiMeta: "x", documentProvenance: { activities: "x", revisions: [null, { summary: null }, { summary: { paperInputs: "x", voiceInputs: [null, 1] } }] } },
      { documentProvenance: { activities: [null, { used: "x" }, { used: [1, null] }], revisions: "x" } },
    ];
    for (const b of broken) {
      expect(() => extractNoteRelations(NOTE, b as GraphiumDocument)).not.toThrow();
    }
    expect(extractNoteRelations(NOTE, null as unknown as GraphiumDocument)).toEqual([]);
  });

  it("同じ入力に同じ出力で、入力を書き換えない", () => {
    const doc = makeDoc(
      {
        derivedFromNoteId: "n-d",
        noteLinks: [{ targetNoteId: "n-l", sourceBlockId: "b", type: "derived_from" }],
        citedAssetFileIds: ["a", "url:https://example.com/u"],
        wikiMeta: { kind: "topic", derivedFromNotes: ["pdf:p"], relatedAtoms: [{ atomId: "a-1", relationType: "contradicts", citation: "c" }] },
        documentProvenance: { activities: [{ id: "x", used: ["n-1"] }], revisions: [], agents: [] },
      },
      [
        page({
          provLinks: [{ id: "l", sourceBlockId: "a", targetBlockId: "b", targetNoteId: "n-o", type: "used" }],
          links: [{ id: "o", sourceBlockId: "a", targetBlockId: "b", type: "used", nested: { k: 1 } }],
          tableMeta: { t: { noteLinks: { r: "n-r" } } },
        }),
      ],
    );
    const before = structuredClone(doc);
    const first = extractNoteRelations(NOTE, doc);
    const second = extractNoteRelations(NOTE, doc);
    expect(second).toEqual(first);
    expect(doc).toEqual(before);
    // 出力の attrs を書き換えても入力に影響しない
    for (const r of first) if (r.attrs) for (const k of Object.keys(r.attrs)) r.attrs[k] = "壊す";
    expect(doc).toEqual(before);
  });
});

// ──────────────────────────────────────────────
// 今の読み手の再現
// ──────────────────────────────────────────────

/** 一覧の索引の outgoingLinks を、関係から作る（先頭ページ・今の索引と同じ並び） */
function outgoingLinksFromRelations(rels: Relation[], page0HasTableMeta: boolean): NoteIndexEntry["outgoingLinks"] {
  const out: NoteIndexEntry["outgoingLinks"] = [];
  const on = (site: string) => rels.filter((r) => r.site === site && (r.pageIndex === undefined || r.pageIndex === 0));
  for (const r of on("page.provLinks")) {
    const targetNoteId = r.attrs?.targetNoteId;
    if (typeof targetNoteId !== "string" || !targetNoteId) continue;
    out.push({ targetNoteId, targetBlockId: (r.attrs?.targetBlockId as string) || undefined, layer: "prov" });
  }
  for (const r of on("page.knowledgeLinks")) {
    const targetNoteId = r.attrs?.rawId ?? (r.to.kind === "note" ? r.to.id : undefined);
    out.push({ targetNoteId: targetNoteId as string, targetBlockId: (r.attrs?.targetBlockId as string) || undefined, layer: "knowledge" });
  }
  // tableMeta を持つページは tableMeta だけ。無ければ古い indexTables
  for (const r of on(page0HasTableMeta ? "page.tableMeta.noteLinks" : "page.indexTables")) {
    out.push({ targetNoteId: (r.to as { id: string }).id, layer: "knowledge" });
  }
  for (const r of on("doc.derivedFromNoteId")) out.push({ targetNoteId: (r.to as { id: string }).id, layer: "prov" });
  for (const r of on("doc.noteLinks")) {
    out.push({
      targetNoteId: (r.to as { id: string }).id,
      targetBlockId: r.from.kind === "block" ? r.from.id : undefined,
      layer: "prov",
      via: "noteLink",
    });
  }
  return out;
}

const knowledgeLink = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  sourceBlockId: "b-k",
  targetBlockId: "",
  type: "reference",
  layer: "knowledge",
  createdBy: "human",
  ...extra,
});

const richDocs: Record<string, GraphiumDocument> = {
  "新しい形（tableMeta あり）": makeDoc(
    {
      derivedFromNoteId: "n-parent",
      derivedFromBlockId: "b-p",
      noteLinks: [
        { targetNoteId: "n-child", sourceBlockId: "b-c", type: "derived_from" },
        { targetNoteId: "n-mention", sourceBlockId: "", type: "derived_from" },
      ],
      templateFrom: { sharedId: "tpl-s", hash: "h", userTemplateId: "tpl-u", title: "型", usedAt: "x" },
      importSource: { path: "a.md", contentHash: "sha256:bbb", importedAt: "x" },
      wikiMeta: { kind: "claim", derivedFromNotes: ["n-src", "pdf:f-1", "chat:77"], derivedFromChats: [], derivedFromClaims: ["c-1", "c-2"], generatedAt: "x", generatedBy: { model: "m" } },
    },
    [
      page({
        provLinks: [
          { id: "l1", sourceBlockId: "b-1", targetBlockId: "b-2", targetNoteId: "n-up1", type: "used", layer: "prov", createdBy: "human" },
          { id: "l2", sourceBlockId: "b-1", targetBlockId: "b-3", type: "generated", layer: "prov", createdBy: "human" },
          { id: "l3", sourceBlockId: "b-1", targetBlockId: "", targetNoteId: "n-up2", type: "informed_by", layer: "prov", createdBy: "ai" },
        ],
        knowledgeLinks: [knowledgeLink("k1", { targetNoteId: "n-k1", targetBlockId: "b-t" }), knowledgeLink("k2", { targetNoteId: "memo:m-1" })],
        tableMeta: { t1: { noteLinks: { 配合A: "n-ra", 配合B: "n-rb" } }, t2: { caption: "名前だけ" }, t3: { noteLinks: { 配合C: "n-rc" } } },
        // tableMeta があるページの indexTables は索引が読まない
        indexTables: { t1: { 古い: "n-old" } },
      }),
      page({
        provLinks: [{ id: "l9", sourceBlockId: "b-9", targetBlockId: "b-8", targetNoteId: "n-page2", type: "used", layer: "prov", createdBy: "human" }],
        knowledgeLinks: [knowledgeLink("k9", { targetNoteId: "n-k9" })],
      }),
    ],
  ),
  "indexTables だけ": makeDoc({ derivedFromNoteId: "n-parent" }, [
    page({
      provLinks: [{ id: "l1", sourceBlockId: "b-1", targetBlockId: "b-2", targetNoteId: "n-up1", type: "used", layer: "prov", createdBy: "human" }],
      knowledgeLinks: [knowledgeLink("k1", { targetNoteId: "n-k1" })],
      indexTables: { t1: { 配合A: "n-ra" }, t2: { 配合B: "n-rb", 配合C: "n-rc" } },
    }),
  ]),
  "欄が少ない": makeDoc({ noteLinks: [{ targetNoteId: "n-x", sourceBlockId: "b-x", type: "derived_from" }] }),
};

describe("今の読み手の再現: buildIndexEntry", () => {
  for (const [name, doc] of Object.entries(richDocs)) {
    it(`outgoingLinks と派生・出自の欄が並び順まで一致する（${name}）`, () => {
      const entry = buildIndexEntry(NOTE, doc);
      if (name !== "欄が少ない") expect(entry.outgoingLinks.length).toBeGreaterThanOrEqual(4);
      const rels = extractNoteRelations(NOTE, doc);
      expect(outgoingLinksFromRelations(rels, !!doc.pages[0]?.tableMeta)).toEqual(entry.outgoingLinks);

      const first = (site: string) => rels.find((r) => r.site === site);
      expect((first("doc.derivedFromNoteId")?.to as { id: string } | undefined)?.id).toBe(entry.derivedFromNoteId);
      const tpl = first("doc.templateFrom")?.to;
      expect(tpl && tpl.kind === "template" ? { kind: tpl.templateKind, id: tpl.id } : undefined).toEqual(entry.templateFrom);
      const notes = rels.filter((r) => r.site === "wikiMeta.derivedFromNotes");
      expect(notes.length ? notes.map((r) => r.attrs?.rawId ?? (r.to as { id: string }).id) : undefined).toEqual(entry.derivedFromNotes);
      const claims = rels.filter((r) => r.site === "wikiMeta.derivedFromClaims");
      expect(claims.length ? claims.map((r) => (r.to as { id: string }).id) : undefined).toEqual(entry.derivedFromClaims);
      expect((first("doc.importSource")?.to as { contentHash: string } | undefined)?.contentHash).toBe(entry.importSourceHash);
    });
  }

  it("先頭ページだけを読む今の索引は、pageIndex === 0 で絞れば再現できる（2 ページ目の線は関係には出ている）", () => {
    const doc = richDocs["新しい形（tableMeta あり）"];
    const rels = extractNoteRelations(NOTE, doc);
    expect(rels.some((r) => r.pageIndex === 1 && r.site === "page.provLinks")).toBe(true);
    expect(buildIndexEntry(NOTE, doc).outgoingLinks.some((l) => l.targetNoteId === "n-page2")).toBe(false);
  });
});

/** 素材の索引の「ブロックの中身に由来しない分」を、関係から作る */
function sourceAssetIdsFromRelations(rels: Relation[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rels) {
    const to = r.to;
    switch (r.site) {
      case "doc.sourcePdfFileId":
      case "doc.sourceDocumentFileId":
      case "doc.sourceTextFileId":
      case "documentProvenance.revisions.paperInputs":
      case "documentProvenance.revisions.voiceInputs":
      case "page.tableMeta.source":
      case "page.tableMeta.source.derivation":
        if (to.kind === "asset") ids.add(to.id);
        break;
      case "doc.sourceUrl":
        if (to.kind === "external") ids.add(`url:${to.url}`);
        break;
      case "doc.citedAssetFileIds":
        if (to.kind === "asset") ids.add(to.id);
        else if (to.kind === "external") ids.add(String(r.attrs?.rawId));
        break;
      case "wikiMeta.derivedFromNotes":
        if (to.kind === "external") ids.add(`url:${to.url}`);
        // 素材の索引が数えるのは pdf / document / 会話の素材 id の形をしたものだけ（data image chat memo shared は数えない）
        else if (to.kind === "asset" && (to.assetKind === "pdf" || to.assetKind === "document")) ids.add(to.id);
        else if (to.kind === "asset" && to.assetKind === "conversation" && to.id.startsWith("conv-claude-code-")) ids.add(to.id);
        break;
    }
  }
  return ids;
}

describe("今の読み手の再現: collectSourceAssetFileIdsFromDoc（ブロックの中身に由来しない分）", () => {
  it("ブロックを持たない文書で一致する", () => {
    const doc = makeDoc(
      {
        sourcePdfFileId: "pdf-1",
        sourceDocumentFileId: "doc-1",
        sourceTextFileId: "txt-1",
        sourceUrl: "https://example.com/rye",
        citedAssetFileIds: ["cited-1", "url:https://example.com/cited", "cited-1"],
        wikiMeta: {
          kind: "topic",
          derivedFromNotes: [
            "n-plain",
            "pdf:pdf-2",
            "url:https://example.com/src",
            "document:doc-2",
            "conversation:conv-claude-code-sess1",
            "conversation:not-a-conversation-id",
            "data:d-1",
            "image:i-1",
            "chat:1",
            "memo:m-1",
            "shared:s-1",
          ],
        },
        documentProvenance: {
          activities: [],
          agents: [],
          revisions: [
            { id: "r1", summary: { paperInputs: [{ blockId: "b", sourceFileId: "paper-1" }, { blockId: "c" }], voiceInputs: [{ blockId: "v", sourceFileId: "voice-1" }] } },
            { id: "r2", summary: {} },
          ],
        },
      },
      [
        page({
          tableMeta: {
            t1: { source: { kind: "delimited-file", fileName: "a.csv", fileId: "tbl-1", importedAt: "x", options: {}, derivation: { kind: "filter", fromFileId: "tbl-orig", fromFileName: "o.csv", createdAt: "x" } } },
            t2: { caption: "ソース無し" },
          },
        }),
        page({ tableMeta: { t3: { source: { kind: "delimited-file", fileName: "b.csv", fileId: "tbl-2", importedAt: "x", options: {} } } } }),
      ],
    );
    const expected = collectSourceAssetFileIdsFromDoc(doc);
    expect(expected.size).toBeGreaterThan(10);
    expect(sourceAssetIdsFromRelations(extractNoteRelations(NOTE, doc))).toEqual(expected);
  });

  it("欄が無い文書でも一致する（空）", () => {
    const doc = makeDoc();
    expect(sourceAssetIdsFromRelations(extractNoteRelations(NOTE, doc))).toEqual(collectSourceAssetFileIdsFromDoc(doc));
  });
});

/** 来歴（lineage.ts）の上流を、関係から作る */
function upstreamFromRelations(noteId: string, doc: GraphiumDocument, r: ProvGraphReader): LineageEdge[] {
  const rels = extractNoteRelations(noteId, doc);
  const edges: LineageEdge[] = [];
  const seen = new Set<string>();
  for (const rel of rels.filter((x) => x.site === "page.provLinks")) {
    const target = rel.attrs?.targetNoteId as string | undefined;
    if (!target || target === noteId) continue;
    const sourceBlockId = rel.from.kind === "block" ? rel.from.id : "";
    const targetBlockId = rel.attrs?.targetBlockId as string;
    const key = `${target}:${sourceBlockId}:${targetBlockId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({
      noteId: target,
      title: (rel.attrs?.targetNoteTitle as string) ?? "",
      type: rel.attrs?.linkType as LineageEdge["type"],
      layer: "prov",
      sourceBlockId,
      targetBlockId,
      stepTitle: rel.attrs?.targetStepTitle as string | undefined,
      entityLabel: rel.attrs?.targetEntityLabel as string | undefined,
      createdBy: rel.attrs?.createdBy as string | undefined,
    });
  }
  for (const rel of rels.filter((x) => x.site === "doc.derivedFromNoteId")) {
    const id = (rel.to as { id: string }).id;
    if (id === noteId) continue;
    const blockId = (rel.attrs?.blockId as string) ?? "";
    edges.push({ noteId: id, title: "", type: "derived_from", layer: "prov", sourceBlockId: blockId, targetBlockId: blockId });
  }
  if (doc.source !== "ai") {
    // 今の読み手は pdf → document → url の順（関係の出力順は site 順で url が先）
    const order = ["doc.sourcePdfFileId", "doc.sourceDocumentFileId", "doc.sourceUrl"];
    for (const site of order) {
      for (const rel of rels.filter((x) => x.site === site)) {
        const to = rel.to;
        const id = to.kind === "external" ? `url:${to.url}` : to.kind === "asset" ? `${to.assetKind}:${to.id}` : "";
        edges.push({ noteId: id, title: r.sourceTitle(id), type: "used", layer: "prov", sourceBlockId: "", targetBlockId: "" });
      }
    }
  }
  return edges;
}

function memoryReader(docs: Record<string, GraphiumDocument>): ProvGraphReader {
  return {
    entries: () => [],
    readNote: (id) => docs[id] ?? null,
    sourceTitle: (id) => `題(${id})`,
  };
}

describe("今の読み手の再現: upstreamOf", () => {
  const cases: Record<string, GraphiumDocument> = {
    "PROV の線・派生元・元資料": makeDoc(
      { derivedFromNoteId: "n-parent", derivedFromBlockId: "b-p", sourcePdfFileId: "pdf-1", sourceDocumentFileId: "doc-1", sourceUrl: "https://example.com/rye", sourceTextFileId: "txt-1" },
      [
        page({
          provLinks: [
            { id: "l1", sourceBlockId: "b-1", targetBlockId: "b-2", targetNoteId: "n-up1", targetNoteTitle: "上流 1", targetStepTitle: "捏ねる", targetEntityLabel: "生地", type: "used", layer: "prov", createdBy: "human" },
            // 同じ線の重複（読み手は畳む）
            { id: "l1b", sourceBlockId: "b-1", targetBlockId: "b-2", targetNoteId: "n-up1", type: "used", layer: "prov", createdBy: "human" },
            // 自分自身・同じノート内（読み手は除く）
            { id: "l2", sourceBlockId: "b-1", targetBlockId: "b-3", targetNoteId: NOTE, type: "used", layer: "prov", createdBy: "human" },
            { id: "l3", sourceBlockId: "b-1", targetBlockId: "b-4", type: "generated", layer: "prov", createdBy: "human" },
            { id: "l4", sourceBlockId: "b-5", targetBlockId: "", targetNoteId: "n-up2", type: "informed_by", layer: "prov", createdBy: "ai" },
          ],
          // knowledgeLinks は上流に入らない
          knowledgeLinks: [knowledgeLink("k1", { targetNoteId: "n-k1" })],
        }),
        page({ provLinks: [{ id: "l5", sourceBlockId: "b-9", targetBlockId: "b-8", targetNoteId: "n-up3", type: "reproduction_of", layer: "prov", createdBy: "human" }] }),
      ],
    ),
    "AI 生成ノートは元資料を出さない": makeDoc({ source: "ai", sourcePdfFileId: "pdf-1", sourceUrl: "https://example.com/rye" }, [page()]),
    "自分を派生元にした場合は出さない": makeDoc({ derivedFromNoteId: NOTE }, [page()]),
    "何も無い": makeDoc(),
  };
  for (const [name, doc] of Object.entries(cases)) {
    it(`並び順まで一致する（${name}）`, () => {
      const reader = memoryReader({ [NOTE]: doc });
      expect(upstreamFromRelations(NOTE, doc, reader)).toEqual(upstreamOf(NOTE, reader));
    });
  }
  it("一致の比較が空振りしていない（最初の例は 6 本以上の線を持つ）", () => {
    const doc = cases["PROV の線・派生元・元資料"];
    expect(upstreamOf(NOTE, memoryReader({ [NOTE]: doc })).length).toBeGreaterThanOrEqual(6);
  });
});
