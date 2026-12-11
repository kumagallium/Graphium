import { describe, expect, it } from "vitest";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import type { Relation } from "../../lib/prov-types";
import { buildIndexEntry, legacyOutgoingLinks } from "../navigation/index-file";
import { legacyReaders, upstreamOfWith } from "../prov-graph/lineage";
import type { ProvGraphReader } from "../prov-graph/reader";
import { extractNoteRelations } from "./extract-note-relations";
import { collectSourceAssetFileIdsFromDoc, extractMediaFromBlocks } from "../asset-browser/media-index";
import {
  blockAssetIdsFromRelations,
  mediaMapFromRelations,
  outgoingLinksFromRelations,
  sourceAssetIdsFromRelations,
  upstreamFromRelations,
} from "./relation-readers.test-helpers";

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

  it("page.tableMeta[].source: attrs.tableIndex は tableMeta の中の位置（元の素材が無い表も数える）", () => {
    const opts = { headerRow: 1, endRow: 2 };
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({}, [
        page({
          tableMeta: {
            t0: { source: { kind: "delimited-file", fileName: "a.csv", options: opts } },
            t1: { source: { kind: "delimited-file", fileName: "b.csv", fileId: "f-b", options: opts } },
            t2: { source: { kind: "delimited-file", fileName: "c.csv", options: opts, derivation: { kind: "filter", fromFileId: "f-from" } } },
          },
        }),
      ]),
    );
    expect(rels.map((r) => [r.site, r.attrs?.tableIndex])).toEqual([
      ["page.tableMeta.source", 1],
      ["page.tableMeta.source.derivation", 2],
    ]);
  });

  it("documentProvenance.revisions: attrs.revisionIndex は revisions の中の位置（読めない版も数える）", () => {
    const rels = extractNoteRelations(
      NOTE,
      makeDoc({
        documentProvenance: {
          activities: [],
          revisions: [
            null,
            { id: "r-1", summary: { voiceInputs: [{ sourceFileId: "aud-1" }] } },
            { id: "r-2", summary: { paperInputs: [{ sourceFileId: "img-1" }] } },
          ],
          agents: [],
        },
      }),
    );
    expect(rels.map((r) => [r.site, r.attrs?.revisionIndex])).toEqual([
      ["documentProvenance.revisions.paperInputs", 2],
      ["documentProvenance.revisions.voiceInputs", 1],
    ]);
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
      ["documentProvenance.revisions.paperInputs", "editInput", { kind: "note", id: NOTE }, { kind: "asset", id: "img-1" }, { revisionIndex: 0, revisionId: "rev-1", inputKind: "paper", blockId: "b-1" }],
      ["documentProvenance.revisions.voiceInputs", "editInput", { kind: "note", id: NOTE }, { kind: "asset", id: "aud-1" }, { revisionIndex: 0, revisionId: "rev-1", inputKind: "voice", blockId: "b-3" }],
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
      // 比べる相手は前の読み方（buildIndexEntry は今は同じ関数を通るので、独立に検証する）
      expect(outgoingLinksFromRelations(rels, !!doc.pages[0]?.tableMeta)).toEqual(legacyOutgoingLinks(doc));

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
      expect(upstreamFromRelations(NOTE, doc, extractNoteRelations(NOTE, doc), reader)).toEqual(upstreamOfWith(NOTE, reader, legacyReaders));
    });
  }
  it("一致の比較が空振りしていない（最初の例は 6 本以上の線を持つ）", () => {
    const doc = cases["PROV の線・派生元・元資料"];
    expect(upstreamOfWith(NOTE, memoryReader({ [NOTE]: doc }), legacyReaders).length).toBeGreaterThanOrEqual(6);
  });
});

// ──────────────────────────────────────────────
// ブロックの中身
// ──────────────────────────────────────────────

const blk = (id: string, type: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  props,
  content: [],
  children: [],
  ...extra,
});
const txt = (text: string) => ({ type: "text", text, styles: {} });
const link = (href: string, ...content: unknown[]) => ({ type: "link", href, content });
const inlineImg = (fileId: string) => ({ type: "inlineImage", props: { fileId, name: "x.png" } });
const docOf = (blocks: unknown[], more: GraphiumPage[] = []) => makeDoc({}, [page({ blocks }), ...more]);
const tableContent = (rows: unknown[][]) => ({ type: "tableContent", rows: rows.map((cells) => ({ cells })) });

describe("extractNoteRelations: ブロックの中身", () => {
  it("block.props.url: 画像・動画・音声・ファイル・PDF・bookmark だけ。空・文字列でない・ほかの種類は出さない", () => {
    const types = ["image", "video", "audio", "file", "pdf", "bookmark"];
    const blocks = [
      ...types.map((t, i) => blk(`b${i}`, t, { url: `https://example.com/${t}` })),
      blk("e", "image", { url: "" }),
      blk("n", "image", { url: 5 }),
      blk("p", "paragraph", { url: "https://example.com/not-media" }),
    ];
    const rels = bySite(extractNoteRelations(NOTE, docOf(blocks)), "block.props.url");
    expect(rels).toHaveLength(6);
    expect(rels[0]).toEqual({
      type: "embedsMedia",
      from: { kind: "block", noteId: NOTE, id: "b0" },
      to: { kind: "url", url: "https://example.com/image" },
      site: "block.props.url",
      pageIndex: 0,
      ordinal: 0,
      attrs: { blockType: "image", blockPath: [0] },
    });
    expect(rels.map((r) => r.ordinal)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rels.map((r) => r.attrs?.blockType)).toEqual(types);
  });

  it("block.id が空でない文字列でなければ、from は self（ノート）", () => {
    const rels = extractNoteRelations(
      NOTE,
      docOf([{ type: "image", props: { url: "u1" } }, { id: "", type: "image", props: { url: "u2" } }, { id: 3, type: "image", props: { url: "u3" } }]),
    );
    expect(rels.map((r) => r.from)).toEqual([
      { kind: "note", id: NOTE },
      { kind: "note", id: NOTE },
      { kind: "note", id: NOTE },
    ]);
  });

  it("children を全ブロック種で辿る。前順（親 → 子）で、blockPath は page.blocks からの添字", () => {
    const deep = blk("d", "image", { url: "u-deep" });
    const blocks = [
      blk("a", "paragraph"),
      blk("b", "image", { url: "u-b" }),
      blk("c", "columnList", {}, {
        children: [blk("c0", "column", {}, { children: [null, "文字列", blk("c0x", "image", { url: "u-c01" }), deep] }), blk("c1", "image", { url: "u-c1" })],
      }),
      blk("z", "image", { url: "u-z" }),
    ];
    const rels = bySite(extractNoteRelations(NOTE, docOf(blocks)), "block.props.url");
    expect(rels.map((r) => [(r.to as { url: string }).url, r.attrs?.blockPath])).toEqual([
      ["u-b", [1]],
      ["u-c01", [2, 0, 2]],
      ["u-deep", [2, 0, 3]],
      ["u-c1", [2, 1]],
      ["u-z", [3]],
    ]);
  });

  it("block.inlineLink: href が空でない文字列の link。direct は block.content 直下・表のセル直下だけ", () => {
    const blocks = [
      // 本文: 直下の link は direct、link の中の入れ子の link は direct でない
      blk("p", "paragraph", {}, { content: [txt("a"), link("https://a.example/", txt("x"), link("https://nested.example/", txt("y"))), link(""), { type: "link", href: 5 }] }),
      // 表: セルが配列 → その直下は direct。セルが tableCell オブジェクト → その直下は direct
      blk("t", "table", {}, {
        content: tableContent([
          [[link("https://cell-array.example/")], { type: "tableCell", content: [link("https://cell-obj.example/", txt("z"))] }],
          [{ type: "tableCell", content: [{ type: "link", href: "https://cell-obj2.example/", content: [link("https://cell-nested.example/")] }] }],
        ]),
      }),
      // 入れ子の配列・オブジェクト型の content
      blk("q", "paragraph", {}, { content: [[link("https://array-in-array.example/")]] }),
    ];
    const rels = bySite(extractNoteRelations(NOTE, docOf(blocks)), "block.inlineLink");
    expect(rels.map((r) => [(r.to as { url: string }).url, r.attrs?.direct, r.attrs?.blockPath, (r.from as { id: string }).id])).toEqual([
      ["https://a.example/", true, [0], "p"],
      ["https://nested.example/", undefined, [0], "p"],
      ["https://cell-array.example/", true, [1], "t"],
      ["https://cell-obj.example/", true, [1], "t"],
      ["https://cell-obj2.example/", true, [1], "t"],
      ["https://cell-nested.example/", undefined, [1], "t"],
      ["https://array-in-array.example/", undefined, [2], "q"],
    ]);
    expect(rels.every((r) => r.type === "linksTo" && r.pageIndex === 0)).toBe(true);
    expect(rels.map((r) => r.ordinal)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("block.inlineImage: 本文・表のセル・link の中。fileId が空でない文字列のものだけ", () => {
    const blocks = [
      blk("p", "paragraph", {}, { content: [txt("a"), inlineImg("f-1"), link("https://l.example/", inlineImg("f-2")), { type: "inlineImage", props: { fileId: "" } }, { type: "inlineImage" }] }),
      blk("t", "table", { }, { content: tableContent([[[inlineImg("f-3")], { type: "tableCell", content: [inlineImg("f-4")] }]]) }),
    ];
    const rels = bySite(extractNoteRelations(NOTE, docOf(blocks)), "block.inlineImage");
    expect(rels.map((r) => [(r.to as { id: string }).id, r.attrs?.direct])).toEqual([
      ["f-1", true],
      ["f-2", undefined],
      ["f-3", true],
      ["f-4", true],
    ]);
    expect(rels[0]).toMatchObject({ type: "embedsMedia", to: { kind: "asset", id: "f-1" }, from: { kind: "block", id: "p" } });
  });

  it("block.dataTable.source と derivation: derivation は fileId が無くても出す。壊れた source は飛ばす", () => {
    const source = (fileId: string | undefined, derivation?: Record<string, unknown>) =>
      JSON.stringify({ kind: "delimited-file", fileName: "温度.csv", ...(fileId ? { fileId } : {}), importedAt: "2026-01-01", options: { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false }, ...(derivation ? { derivation } : {}) });
    const der = { kind: "filter", fromFileId: "f-from", fromFileName: "全部.csv", columns: [], conditions: [], sourceRows: 3, resultRows: 1, createdAt: "2026-01-02" };
    const blocks = [
      blk("d1", "dataTable", { source: source("f-1", der) }),
      blk("d2", "dataTable", { source: source(undefined, der) }),
      blk("d3", "dataTable", { source: "{壊れた" }),
      blk("d4", "dataTable", { source: 5 }),
      blk("d5", "paragraph", { source: source("f-x") }),
    ];
    const rels = extractNoteRelations(NOTE, docOf(blocks));
    const s = bySite(rels, "block.dataTable.source");
    const d = bySite(rels, "block.dataTable.source.derivation");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({
      type: "tableSource",
      to: { kind: "asset", id: "f-1" },
      from: { kind: "block", id: "d1" },
      attrs: { fileName: "温度.csv", importedAt: "2026-01-01", sourceKind: "delimited-file", blockType: "dataTable", blockPath: [0] },
    });
    expect(d.map((r) => [(r.from as { id: string }).id, (r.to as { id: string }).id, r.ordinal])).toEqual([
      ["d1", "f-from", 0],
      ["d2", "f-from", 1],
    ]);
    expect(d[0].attrs).toMatchObject({ fromFileName: "全部.csv", createdAt: "2026-01-02", derivationKind: "filter" });
  });

  it("block.meetingTranscript: 録音の fileId と、議事録・メモのノート（role）", () => {
    const blocks = [
      blk("m", "meetingTranscript", { fileId: "f-aud", minutesNoteId: "n-min", memoNoteIds: JSON.stringify(["n-m1", "", 3, "n-m2"]) }),
      blk("m2", "meetingTranscript", { fileId: "", minutesNoteId: "", memoNoteIds: "壊れた" }),
      blk("m3", "meetingTranscript", { memoNoteIds: JSON.stringify({ a: 1 }) }),
    ];
    const rels = extractNoteRelations(NOTE, docOf(blocks));
    expect(bySite(rels, "block.meetingTranscript.fileId")).toMatchObject([{ type: "transcribes", to: { kind: "asset", id: "f-aud" }, from: { kind: "block", id: "m" } }]);
    const notes = bySite(rels, "block.meetingTranscript.notes");
    expect(notes.map((r) => [r.type, (r.to as { id: string }).id, r.attrs?.role, r.ordinal])).toEqual([
      ["recordingNote", "n-min", "minutes", 0],
      ["recordingNote", "n-m1", "memo", 1],
      ["recordingNote", "n-m2", "memo", 2],
    ]);
    expect(notes[0].to).toEqual({ kind: "note", id: "n-min" });
  });

  it("block.chart: assetSources と、asset: で始まる系列（rawId に元の文字）", () => {
    const options = { headerRow: 1, endRow: 10, delimiter: "comma", collapseConsecutive: false };
    const config = JSON.stringify({
      assetSources: [{ fileId: "f-csv-1", fileName: "a.csv", options }, { fileId: "f-csv-2", fileName: "b.csv", options }],
      series: [
        { sourceBlockId: "asset:f-csv-1", xColumn: "x", yColumn: "y" },
        { sourceBlockId: "tbl-1", xColumn: "x", yColumn: "y" },
        { sourceBlockId: "asset:", xColumn: "x", yColumn: "y" },
        { sourceBlockId: "asset:f-csv-2", xColumn: "x", yColumn: "y2" },
      ],
    });
    const blocks = [blk("c", "chart", { config, sourceBlockId: "" }), blk("c2", "chart", { config: "{壊れた", sourceBlockId: 5 }), blk("c3", "chart", {})];
    const rels = extractNoteRelations(NOTE, docOf(blocks));
    expect(bySite(rels, "block.chart.assetSources").map((r) => [r.type, (r.to as { id: string }).id, r.ordinal])).toEqual([
      ["chartSource", "f-csv-1", 0],
      ["chartSource", "f-csv-2", 1],
    ]);
    const series = bySite(rels, "block.chart.series");
    expect(series.map((r) => [(r.to as { id: string }).id, r.attrs?.rawId])).toEqual([
      ["f-csv-1", "asset:f-csv-1"],
      ["f-csv-2", "asset:f-csv-2"],
    ]);
    expect(series[0].from).toEqual({ kind: "block", noteId: NOTE, id: "c" });
  });

  it("block.mcpApp.snapshotFileId", () => {
    const rels = extractNoteRelations(NOTE, docOf([blk("a", "mcpApp", { snapshotFileId: "f-snap" }), blk("b", "mcpApp", { snapshotFileId: "" }), blk("c", "mcpApp", {})]));
    expect(bySite(rels, "block.mcpApp.snapshotFileId")).toMatchObject([{ type: "snapshot", to: { kind: "asset", id: "f-snap" }, from: { id: "a" } }]);
  });

  it("block.mcpApp.htmlFileId", () => {
    const rels = extractNoteRelations(NOTE, docOf([blk("a", "mcpApp", { snapshotFileId: "f-snap", htmlFileId: "f-html" }), blk("b", "mcpApp", { htmlFileId: "" }), blk("c", "mcpApp", {})]));
    expect(bySite(rels, "block.mcpApp.htmlFileId")).toMatchObject([{ type: "embedsMedia", to: { kind: "asset", id: "f-html" }, from: { id: "a" } }]);
    // snapshot → html の順で出る
    expect(rels.map((r) => r.site)).toEqual(["block.mcpApp.snapshotFileId", "block.mcpApp.htmlFileId"]);
  });

  it("block.python.output.image: 残した結果が指す図（検証に通る output だけ。shared-blob: は数えない）", () => {
    const out = (images: unknown[]) => JSON.stringify({ v: 1, ranAt: "2026-12-11T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8", packages: [], stdout: "", stderr: "", repr: "", error: "", images });
    const img = (fileId: string) => ({ fileId, width: 10, height: 10 });
    const rels = extractNoteRelations(NOTE, docOf([
      blk("a", "python", { code: "x", output: out([img("f-fig1"), img("f-fig2"), img("shared-blob:sha256:aa")]) }),
      blk("b", "python", { code: "x", output: "{" }),
      blk("c", "python", { code: "x", output: out([{ fileId: "bad id", width: 1, height: 1 }]) }),
      blk("d", "python", { code: "x" }),
    ]));
    expect(bySite(rels, "block.python.output.image")).toMatchObject([
      { type: "embedsMedia", to: { kind: "asset", id: "f-fig1" }, from: { id: "a" } },
      { type: "embedsMedia", to: { kind: "asset", id: "f-fig2" }, from: { id: "a" } },
    ]);
  });

  it("block.mcpApp: shared-blob: は手元の素材ではないので、つながりに数えない", () => {
    const rels = extractNoteRelations(NOTE, docOf([blk("a", "mcpApp", { source: "html", snapshotFileId: "shared-blob:sha256:aa", htmlFileId: "shared-blob:sha256:bb" })]));
    expect(rels).toEqual([]);
  });

  it("block.sharedCitation: 境界をまたぐ。ハッシュ・日時・種別だけ attrs に。作者名・題は流さない", () => {
    const rels = extractNoteRelations(
      NOTE,
      docOf([
        blk("s", "sharedCitation", {
          sharedId: "sh-1",
          citedHash: "h-1",
          entryType: "note",
          citedAt: "2026-03-01T00:00:00.000Z",
          cachedAuthor: "山田 太郎",
          cachedTitle: "題",
          citedVersion: 2,
        }),
        blk("s2", "sharedCitation", { sharedId: "" }),
        blk("s3", "sharedCitation", { sharedId: "sh-2", citedHash: { x: 1 } }),
      ]),
    );
    const c = bySite(rels, "block.sharedCitation");
    expect(c).toHaveLength(2);
    expect(c[0]).toEqual({
      type: "citesShared",
      from: { kind: "block", noteId: NOTE, id: "s" },
      to: { kind: "shared", id: "sh-1" },
      site: "block.sharedCitation",
      pageIndex: 0,
      ordinal: 0,
      crossesBoundary: true,
      attrs: { blockType: "sharedCitation", blockPath: [0], hash: "h-1", citedAt: "2026-03-01T00:00:00.000Z", entryType: "note" },
    });
    expect(JSON.stringify(c)).not.toContain("山田");
    expect(c[1].attrs).toEqual({ blockType: "sharedCitation", blockPath: [2] });
  });

  it("2 ページ目は pageIndex: 1 で、ordinal は（site, pageIndex）ごとに 0 から", () => {
    const doc = docOf([blk("a", "image", { url: "u-0" })], [page({ blocks: [blk("b", "image", { url: "u-1" }), blk("c", "image", { url: "u-2" })] })]);
    const rels = bySite(extractNoteRelations(NOTE, doc), "block.props.url");
    expect(rels.map((r) => [r.pageIndex, r.ordinal, r.attrs?.blockPath])).toEqual([
      [0, 0, [0]],
      [1, 0, [0]],
      [1, 1, [1]],
    ]);
  });

  it("出力の順: ブロックの site は既存の site の出力のうしろ（site 順 → ページ順 → 歩いた順）", () => {
    const doc = makeDoc({ derivedFromNoteId: "n-d", wikiMeta: { topicIds: ["t-1"] } }, [
      page({
        provLinks: [{ id: "l", sourceBlockId: "a", targetBlockId: "b", type: "used" }],
        blocks: [
          blk("p", "paragraph", {}, { content: [link("https://l.example/"), inlineImg("f-i")] }),
          blk("i", "image", { url: "u-i" }),
          blk("m", "mcpApp", { snapshotFileId: "f-s", htmlFileId: "f-h" }),
        ],
      }),
    ]);
    const rels = extractNoteRelations(NOTE, doc);
    expect(rels.map((r) => r.site)).toEqual([
      "doc.derivedFromNoteId",
      "page.provLinks",
      "wikiMeta.topicIds",
      "block.props.url",
      "block.inlineLink",
      "block.inlineImage",
      "block.mcpApp.snapshotFileId",
      "block.mcpApp.htmlFileId",
    ]);
  });

  it("壊れた形のブロックでも例外を投げず、入力を書き換えない", () => {
    const weird: unknown[] = [
      null,
      "x",
      5,
      [],
      {},
      { type: 5, props: 5, content: 5, children: 5 },
      { id: "a", type: "image", props: null, content: null, children: null },
      { id: "a", type: "paragraph", props: [], content: "文字列", children: "x" },
      { id: "b", type: "paragraph", content: [null, 5, "x", [null], { type: "link" }, { type: "link", href: null }, { type: "inlineImage", props: null }] },
      { id: "c", type: "table", content: { type: "tableContent", rows: [null, 5, { cells: null }, { cells: "x" }, { cells: [null, 5, [null, 3]] }] } },
      { id: "d", type: "table", content: { rows: "x" } },
      { id: "e", type: "chart", props: { config: { a: 1 }, sourceBlockId: { b: 2 } } },
      { id: "f", type: "dataTable", props: { source: { a: 1 } } },
      { id: "g", type: "meetingTranscript", props: { memoNoteIds: [1], minutesNoteId: {} } },
      { id: "h", type: "sharedCitation", props: { sharedId: ["x"] } },
      { id: "i", type: "columnList", children: [null, 3, { id: "j", type: "image", props: { url: "u" }, children: [{ id: "k", type: "mcpApp", props: { snapshotFileId: "s" } }] }] },
    ];
    for (const blocks of [weird, null, "x", { a: 1 }, 5]) {
      const doc = makeDoc({}, [page({ blocks }), null as never, 5 as never, page({ blocks: weird })]);
      const before = structuredClone(doc);
      expect(() => extractNoteRelations(NOTE, doc)).not.toThrow();
      expect(doc).toEqual(before);
    }
    // 深い入れ子でも落ちない
    let deep: Record<string, unknown> = { id: "leaf", type: "image", props: { url: "u-leaf" } };
    for (let i = 0; i < 20000; i++) deep = { id: `n${i}`, type: "column", children: [deep] };
    expect(bySite(extractNoteRelations(NOTE, docOf([deep])), "block.props.url")).toHaveLength(1);
    // 出力の attrs（blockPath）を書き換えても入力・次の結果に影響しない
    const doc = docOf([blk("a", "image", { url: "u" })]);
    const first = extractNoteRelations(NOTE, doc);
    (first[0].attrs!.blockPath as number[]).push(99);
    expect(extractNoteRelations(NOTE, doc)[0].attrs!.blockPath).toEqual([0]);
  });
});

describe("今の読み手の再現: extractMediaFromBlocks・ブロック由来の素材 ID（入れ子・上書き・表のセル）", () => {
  const complex = () =>
    docOf([
      // 親の画像と同じ URL を、子の画像が上書きする（Map の位置は親のまま・blockId は子）
      blk("a", "image", { url: "u-shared" }, { children: [blk("a1", "image", { url: "u-shared" }), blk("a2", "paragraph", {}, { content: [link("u-link-a2")], children: [blk("a2x", "video", { url: "u-link-a2" })] })] }),
      // リンクは未登録のときだけ。そのブロックの media の URL と同じなら media が先
      blk("b", "pdf", { url: "u-b" }, { content: [link("u-b"), link("u-b-link"), link("u-b-link")] }),
      // 直後の兄弟が、同じ URL のリンクを持つ（兄弟どうしでは未登録のときだけ）
      blk("c", "paragraph", {}, { content: [link("u-b-link"), link("u-c")] }),
      // 表のセル（配列のセル・tableCell のセル）と、直下でない link
      blk("t", "table", {}, { content: tableContent([[[link("u-cell-array")], { type: "tableCell", content: [link("u-cell-obj", link("u-not-direct"))] }]]) }),
      // 親に links があり、子が同じ URL の link を持つ（子の結果が上書き）
      blk("d", "paragraph", {}, { content: [link("u-d")], children: [blk("d1", "paragraph", {}, { content: [link("u-d")] })] }),
      // id の無い中間ブロックの子
      { type: "columnList", children: [{ type: "column", children: [blk("e", "audio", { url: "u-e" })] }] },
    ]);

  it("関係だけから、先頭ページの url → blockId の Map が並び順まで再現できる", () => {
    const doc = complex();
    const expected = [...extractMediaFromBlocks(doc.pages[0].blocks).entries()];
    expect(expected.length).toBeGreaterThan(8);
    expect([...mediaMapFromRelations(extractNoteRelations(NOTE, doc)).entries()]).toEqual(expected);
  });

  it("2 ページ目の関係は Map に入れない（先頭ページだけ読む読み手）", () => {
    const doc = docOf([blk("a", "image", { url: "u-0" })], [page({ blocks: [blk("b", "image", { url: "u-1" })] })]);
    expect([...mediaMapFromRelations(extractNoteRelations(NOTE, doc)).entries()]).toEqual([["u-0", "a"]]);
  });

  it("ブロック由来の素材 ID: 関係の和が、全ページ分の collectSourceAssetFileIdsFromDoc と一致する", () => {
    const options = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };
    const src = JSON.stringify({ kind: "delimited-file", fileName: "a.csv", fileId: "f-src", importedAt: "x", options, derivation: { kind: "filter", fromFileId: "f-from", fromFileName: "b.csv", columns: [], conditions: [], sourceRows: 1, resultRows: 1, createdAt: "x" } });
    const config = JSON.stringify({ assetSources: [{ fileId: "f-chart", fileName: "c.csv", options }], series: [{ sourceBlockId: "asset:f-chart", yColumn: "y" }] });
    const doc = docOf(
      [
        blk("p", "paragraph", {}, { content: [inlineImg("f-inline")], children: [blk("d", "dataTable", { source: src })] }),
        blk("m", "meetingTranscript", { fileId: "f-aud", minutesNoteId: "n-1" }),
        blk("i", "image", { url: "u" }),
      ],
      [page({ blocks: [blk("c", "chart", { config }), blk("s", "mcpApp", { snapshotFileId: "f-snap", htmlFileId: "f-html" }), blk("x", "sharedCitation", { sharedId: "sh" })] })],
    );
    const rels = extractNoteRelations(NOTE, doc);
    const mine = new Set([...sourceAssetIdsFromRelations(rels), ...blockAssetIdsFromRelations(rels)]);
    expect([...mine].sort()).toEqual(["f-aud", "f-chart", "f-from", "f-html", "f-inline", "f-snap", "f-src"]);
    expect([...mine].sort()).toEqual([...collectSourceAssetFileIdsFromDoc(doc as never)].sort());
  });
});
