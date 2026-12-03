// 付属情報の収集（collectNoteProvExtras）のテスト

import { describe, it, expect } from "vitest";
import { collectNoteProvExtras } from "./note-extras";
import { buildNoteProvJsonLd } from "./note-export";
import { generateProvDocument } from "../prov-generator/generator";
import type { GraphiumDocument } from "../../lib/document-types";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture/capture-store";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import type { BlockLink } from "../block-link/link-types";

const NOTE_ID = "note-1";

function makeDoc(over?: Partial<GraphiumDocument> & { page?: Record<string, any> }): GraphiumDocument {
  const { page, ...rest } = over ?? {};
  return {
    version: 6,
    title: "ノート",
    pages: [
      {
        id: "p1",
        title: "Main",
        blocks: [],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        ...page,
      },
    ],
    createdAt: "2026-10-01T00:00:00.000Z",
    modifiedAt: "2026-10-29T00:00:00.000Z",
    ...rest,
  } as GraphiumDocument;
}

function media(over: Partial<MediaIndexEntry> & { fileId: string }): MediaIndexEntry {
  return {
    name: over.fileId,
    type: "pdf",
    mimeType: "application/pdf",
    url: "",
    thumbnailUrl: "",
    uploadedAt: "2026-09-01T00:00:00.000Z",
    usedIn: [],
    ...over,
  } as MediaIndexEntry;
}

function capture(over: Partial<CaptureEntry> & { id: string }): CaptureEntry {
  return { text: "メモ", createdAt: "2026-10-01T00:00:00.000Z", ...over };
}
const captureIndex = (captures: CaptureEntry[]): CaptureIndex => ({
  version: 1,
  updatedAt: "2026-10-29T00:00:00.000Z",
  captures,
});

describe("collectNoteProvExtras — doc から取る項目", () => {
  it("何も無い doc では modifiedAt と resolveFileId だけになる（値の無いキーは作らない）", () => {
    const extras = collectNoteProvExtras({ doc: makeDoc(), noteId: NOTE_ID });
    expect(Object.keys(extras).sort()).toEqual(["modifiedAt", "resolveFileId"]);
    expect(extras.modifiedAt).toBe("2026-10-29T00:00:00.000Z");
  });

  it("folders / sources / influences / partOfPlanNoteId / tableMeta / chats を拾う", () => {
    const doc = makeDoc({
      noteContexts: ["計画/工程", "材料X"],
      sourceUrl: "https://example.com/p",
      sourceTitle: "Example",
      sourcePdfFileId: "pdf-1",
      sourcePdfName: "paper.pdf",
      sourceDocumentFileId: "doc-1",
      sourceTextFileId: "txt-1",
      derivedFromNoteId: "note-parent",
      templateFrom: { userTemplateId: "ut-1", title: "テンプレ", usedAt: "2026-10-01T00:00:00Z" },
      forkedFrom: { sharedId: "sh-1", hash: "h", authorName: "A", authorEmail: "a@example.com", forkedAt: "2026-10-01T00:00:00Z" },
      importSource: { path: "data/a.txt", contentHash: "sha256:aa", importedAt: "2026-10-01T00:00:00Z" },
      citedAssetFileIds: ["img-1"],
      partOfPlanNoteId: "plan-1",
      noteLinks: [{ targetNoteId: "child-1", sourceBlockId: "b1", type: "derived_from" }],
      chats: [
        {
          id: "c1",
          scopeBlockId: "b1",
          scopeType: "block",
          generatedBy: { agent: "chat", sessionId: "s", model: "claude-x" },
          messages: [
            { role: "user", content: "q", timestamp: "2026-10-02T00:00:00Z" },
            { role: "assistant", content: "a", timestamp: "2026-10-02T00:00:01Z" },
          ],
          createdAt: "2026-10-02T00:00:00Z",
          modifiedAt: "2026-10-02T00:00:01Z",
        },
        { id: "empty", scopeBlockId: "b2", scopeType: "block", messages: [], createdAt: "x", modifiedAt: "x" },
      ],
      page: {
        knowledgeLinks: [
          { id: "k1", sourceBlockId: "b1", targetBlockId: "x", type: "reference", layer: "knowledge", createdBy: "human", targetNoteId: "wiki-1", targetNoteTitle: "知見" },
          { id: "k2", sourceBlockId: "b2", targetBlockId: "x", type: "reference", layer: "knowledge", createdBy: "human", targetNoteId: "wiki-1" },
          { id: "k3", sourceBlockId: "b2", targetBlockId: "x", type: "reference", layer: "knowledge", createdBy: "human", targetNoteId: NOTE_ID },
        ],
        tableMeta: {
          t1: { caption: " 表 " },
          t2: { columns: { a: ["note-link"] } },
          t3: { source: { kind: "delimited-file", fileName: "f.csv", importedAt: "x", options: {} } },
        },
      },
    } as any);
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "img-1", type: "image", name: "fig.png" })],
    });

    expect(extras.folders).toEqual(["計画/工程", "材料X"]);
    expect(extras.sources).toEqual([
      { kind: "url", id: "https://example.com/p", label: "Example" },
      { kind: "pdf", id: "pdf-1", label: "paper.pdf" },
      { kind: "document", id: "doc-1" },
      { kind: "text", id: "txt-1" },
      { kind: "note", id: "note-parent" },
      { kind: "template", id: "ut-1", label: "テンプレ" },
      { kind: "shared", id: "sh-1" },
      { kind: "import", id: "sha256:aa", label: "data/a.txt" },
    ]);
    // noteLinks（子ノートへの参照）は派生元に入れない
    expect(extras.sources!.some((s) => s.id === "child-1")).toBe(false);
    expect(extras.influences).toEqual([
      { kind: "asset", id: "img-1", type: "image", label: "fig.png" },
      { kind: "wiki", id: "wiki-1", label: "知見" },
    ]);
    expect(extras.partOfPlanNoteId).toBe("plan-1");
    expect(Object.keys(extras.tableMeta!).sort()).toEqual(["t1", "t3"]);
    expect(extras.tableMeta!.t1).toEqual({ caption: "表" });
    expect(extras.chats).toEqual([
      {
        id: "c1",
        scopeBlockId: "b1",
        scopeType: "block",
        model: "claude-x",
        messages: [
          { role: "user", content: "q", timestamp: "2026-10-02T00:00:00Z" },
          { role: "assistant", content: "a", timestamp: "2026-10-02T00:00:01Z" },
        ],
      },
    ]);
  });

  it("wikiEntities から知見リンクの表示名を補う", () => {
    const doc = makeDoc({
      page: {
        knowledgeLinks: [
          { id: "k1", sourceBlockId: "b1", targetBlockId: "x", type: "reference", layer: "knowledge", createdBy: "human", targetNoteId: "wiki-1" },
        ],
      },
    });
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      wikiEntities: [{ id: "wiki-1", title: "Annealing", kind: "claim", status: "x", generatedAt: "x", model: "m", derivedFromNotes: [] }],
    });
    expect(extras.influences).toEqual([{ kind: "wiki", id: "wiki-1", label: "Annealing" }]);
  });

  it("identity は humanAgent に（空なら作らない）", () => {
    expect(collectNoteProvExtras({ doc: makeDoc(), noteId: NOTE_ID, identity: { name: "山田", email: "y@example.com" } }).humanAgent).toEqual({
      name: "山田",
      email: "y@example.com",
    });
    expect(collectNoteProvExtras({ doc: makeDoc(), noteId: NOTE_ID, identity: {} }).humanAgent).toBeUndefined();
  });

  it("既定の resolveFileId は 3 スキームから fileId を取り出す", () => {
    const { resolveFileId } = collectNoteProvExtras({ doc: makeDoc(), noteId: NOTE_ID });
    expect(resolveFileId!("media-server://abc123")).toBe("abc123");
    expect(resolveFileId!("file-media://abc123?x=1")).toBe("abc123");
    expect(resolveFileId!("local-media://a%20b")).toBe("a b");
    expect(resolveFileId!("https://example.com/x.png")).toBeNull();
  });
});

describe("collectNoteProvExtras — メモと素材", () => {
  it("archived / deleted を除き、このノート・参照素材・挿入済みのメモだけ拾う", () => {
    const doc = makeDoc({ citedAssetFileIds: ["pdf-1"] });
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      mediaIndex: new Map([
        ["pdf-1", media({ fileId: "pdf-1", name: "paper.pdf" })],
        ["pdf-2", media({ fileId: "pdf-2" })],
      ]),
      captureIndex: captureIndex([
        capture({ id: "own", sourceNote: { fileId: NOTE_ID, blockId: "b1", blockText: "t" } }),
        capture({ id: "asset", sourceAsset: { fileId: "pdf-1", type: "pdf", pageNumber: 2 } }),
        capture({ id: "other-asset", sourceAsset: { fileId: "pdf-2", type: "pdf" } }),
        capture({ id: "used", usedIn: [{ noteId: NOTE_ID, noteTitle: "n", insertedAt: "2026-10-02T00:00:00Z" }] }),
        capture({ id: "stray", sourceNote: { fileId: "note-other" } }),
        capture({ id: "archived", sourceNote: { fileId: NOTE_ID }, archivedAt: "2026-10-03T00:00:00Z" }),
        capture({ id: "deleted", sourceNote: { fileId: NOTE_ID }, deletedAt: "2026-10-03T00:00:00Z" }),
      ]),
    });
    expect(extras.memos!.map((m) => m.id)).toEqual(["own", "asset", "used"]);
    expect(extras.memos![0]).toMatchObject({
      sourceNote: { fileId: NOTE_ID, blockId: "b1", blockText: "t" },
      usedInThisNote: false,
      edited: false,
      isQuote: false,
    });
    expect(extras.memos![1].sourceAsset).toEqual({ fileId: "pdf-1", type: "pdf", pageNumber: 2 });
    expect(extras.memos![2].usedInThisNote).toBe(true);
  });

  it("つながり（sourceEdge）のメモは、このノートのメモとして両端ごと拾う（空のラベルは落とす）", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc(),
      noteId: NOTE_ID,
      captureIndex: captureIndex([
        capture({
          id: "edge",
          sourceNote: { fileId: NOTE_ID, title: "計画" },
          sourceEdge: { graph: "plan", from: "op-a", to: "op-b", fromLabel: "混合", toLabel: "" },
        }),
        capture({ id: "edge-other", sourceNote: { fileId: "note-other" }, sourceEdge: { graph: "plan", from: "x", to: "y" } }),
      ]),
    });
    expect(extras.memos!.map((m) => m.id)).toEqual(["edge"]);
    expect(extras.memos![0].sourceEdge).toEqual({ graph: "plan", from: "op-a", to: "op-b", fromLabel: "混合" });
  });

  it("isQuote は sourceAsset と出典行（\\n\\n— ）の両方がそろったときだけ。edited は editHistory から", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc({ citedAssetFileIds: ["pdf-1"] }),
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "pdf-1" })],
      captureIndex: captureIndex([
        capture({ id: "q", text: "引用\n\n— paper.pdf", sourceAsset: { fileId: "pdf-1", type: "pdf" } }),
        capture({
          id: "e",
          text: "直した",
          modifiedAt: "2026-10-05T00:00:00Z",
          editHistory: [{ editedAt: "2026-10-05T00:00:00Z", previousText: "前" }],
          sourceAsset: { fileId: "pdf-1", type: "pdf" },
        }),
        capture({ id: "noasset", text: "x\n\n— y", sourceNote: { fileId: NOTE_ID } }),
        // 選んだ文（quote）を持つメモは、本文の出典行を消しても引用メモのまま。quote も書き出しへ渡す
        capture({
          id: "anchored",
          text: "出典行を消した",
          sourceAsset: { fileId: "pdf-1", type: "pdf", pageNumber: 2, quote: { exact: "一文", suffix: "。" } },
        }),
      ]),
    });
    const byId = Object.fromEntries(extras.memos!.map((m) => [m.id, m]));
    expect(byId.anchored.isQuote).toBe(true);
    expect(byId.anchored.sourceAsset).toEqual({
      fileId: "pdf-1",
      type: "pdf",
      pageNumber: 2,
      quote: { exact: "一文", suffix: "。" },
    });
    expect(byId.q.isQuote).toBe(true);
    expect(byId.e.isQuote).toBe(false);
    expect(byId.e.edited).toBe(true);
    expect(byId.e.modifiedAt).toBe("2026-10-05T00:00:00Z");
    expect(byId.noasset.isQuote).toBe(false);
  });

  it("memoQuotes に載っているメモは、usedIn が無くても「このノートに挿入されたメモ」として拾う（本文にブロックがあるものだけ）", () => {
    const quote = (captureId: string) => ({ captureId, quotedAt: "2026-10-30T00:00:00Z", quotedText: "メモ" });
    const extras = collectNoteProvExtras({
      doc: makeDoc({
        page: {
          // b-nested は子ブロック。b-gone は本文に無い（消したブロックに紐づけだけが残った）
          blocks: [
            { id: "b1", type: "quote" },
            { id: "b0", type: "paragraph", children: [{ id: "b-nested", type: "quote" }] },
            // 段落に変えたブロック（紐づけだけが残った）
            { id: "b-changed", type: "paragraph" },
          ],
          memoQuotes: {
            b1: quote("quoted"),
            "b-nested": quote("nested"),
            "b-gone": quote("gone"),
            "b-changed": quote("changed"),
          },
        },
      }),
      noteId: NOTE_ID,
      captureIndex: captureIndex([
        capture({ id: "quoted" }),
        capture({ id: "nested" }),
        capture({ id: "gone" }),
        capture({ id: "changed" }),
        capture({ id: "trashed", deletedAt: "2026-10-03T00:00:00Z" }),
      ]),
    });
    expect(extras.memos!.map((m) => m.id)).toEqual(["quoted", "nested"]);
    expect(extras.memos!.every((m) => m.usedInThisNote)).toBe(true);
  });

  it("assets は参照されるものだけ（引用・出典・usedIn・書き出すメモの素材）で、索引にあるものに限る", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc({ citedAssetFileIds: ["a1"], sourcePdfFileId: "a2", sourceTextFileId: "not-in-index" }),
      noteId: NOTE_ID,
      mediaIndex: [
        media({
          fileId: "a1",
          type: "image",
          name: "fig.png",
          mimeType: "image/png",
          sourceInfo: { authors: ["A"], year: 2020, doi: "10.1/x" },
        }),
        media({ fileId: "a2" }),
        media({ fileId: "a3", usedIn: [{ noteId: NOTE_ID, noteTitle: "n", blockId: "b" }] }),
        media({ fileId: "a4", usedIn: [{ noteId: "note-other", noteTitle: "o", blockId: "b" }] }),
        media({ fileId: "a5" }),
      ],
      captureIndex: captureIndex([
        capture({ id: "m", sourceNote: { fileId: NOTE_ID }, sourceAsset: { fileId: "a5", type: "pdf" } }),
      ]),
    });
    expect(extras.assets!.map((a) => a.fileId).sort()).toEqual(["a1", "a2", "a3", "a5"]);
    const a1 = extras.assets!.find((a) => a.fileId === "a1")!;
    expect(a1).toEqual({
      fileId: "a1",
      type: "image",
      name: "fig.png",
      mimeType: "image/png",
      sourceInfo: { authors: ["A"], year: 2020, doi: "10.1/x" },
    });
  });

  it("captureIndex / mediaIndex が無ければ memos / assets は作らない", () => {
    const extras = collectNoteProvExtras({ doc: makeDoc({ citedAssetFileIds: ["a1"] }), noteId: NOTE_ID });
    expect(extras.memos).toBeUndefined();
    expect(extras.assets).toBeUndefined();
  });
});

describe("collectNoteProvExtras — 計画の線の名前", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const planDoc = (): GraphiumDocument =>
    makeDoc({
      noteContexts: ["計画"],
      page: {
        blocks: [
          {
            id: "t1",
            type: "table",
            content: {
              type: "tableContent",
              rows: [
                { cells: ["工程", "入力元"].map(cell) },
                { cells: ["@合成", ""].map(cell) },
                { cells: ["@焼成", "合成"].map(cell) },
              ],
            },
          },
        ],
        tableMeta: {
          t1: {
            noteLinks: { "@合成": "note-a", "@焼成": "note-b" },
            columns: { 工程: ["note-link"], 入力元: ["planned-input"] },
            edgeLabels: { 焼成: { 合成: "反応生成物" } },
          },
        },
      },
    });
  const entry = (noteId: string, over?: Partial<NoteIndexEntry>): NoteIndexEntry =>
    ({
      noteId,
      title: noteId,
      modifiedAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-10-01T00:00:00.000Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
      ...over,
    }) as NoteIndexEntry;
  const index = (): GraphiumIndex => ({
    version: 32,
    updatedAt: "2026-10-01T00:00:00.000Z",
    notes: [
      entry("plan-1", {
        noteContexts: ["計画"],
        outgoingLinks: [
          { targetNoteId: "note-a", layer: "knowledge" },
          { targetNoteId: "note-b", layer: "knowledge" },
        ],
      }),
      entry("note-a"),
      entry("note-b"),
    ],
  });
  const link = (targetNoteId: string): BlockLink => ({
    id: "l1",
    sourceBlockId: "b",
    targetBlockId: "t",
    type: "informed_by",
    layer: "prov",
    createdBy: "human",
    targetNoteId,
    targetEntityId: "e1",
  });

  it("計画の表の inputLabels から、供給側の行名で引く", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc(),
      noteId: "note-b",
      planContext: { index: index(), planDocs: new Map([["plan-1", planDoc()]]) },
    });
    expect(extras.edgeLabelForLink).toBeTypeOf("function");
    expect(extras.edgeLabelForLink!(link("note-a"))).toBe("反応生成物");
    // 計画に無い供給元・名前の無い組は undefined
    expect(extras.edgeLabelForLink!(link("note-zzz"))).toBeUndefined();
  });

  it("計画が見つからない・planContext が無いときは edgeLabelForLink を作らない", () => {
    expect(collectNoteProvExtras({ doc: makeDoc(), noteId: "note-b" }).edgeLabelForLink).toBeUndefined();
    expect(
      collectNoteProvExtras({ doc: makeDoc(), noteId: "note-unrelated", planContext: { index: index(), planDocs: new Map() } })
        .edgeLabelForLink,
    ).toBeUndefined();
    // 計画の doc が渡されていなければ名前は引けない
    const extras = collectNoteProvExtras({
      doc: makeDoc(),
      noteId: "note-b",
      planContext: { index: index(), planDocs: new Map() },
    });
    expect(extras.edgeLabelForLink!(link("note-a"))).toBeUndefined();
  });
});

describe("collectNoteProvExtras — ノート間のつながり（references）", () => {
  const entry = (noteId: string, over?: Partial<NoteIndexEntry>): NoteIndexEntry =>
    ({
      noteId,
      title: noteId,
      modifiedAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-10-01T00:00:00.000Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
      ...over,
    }) as NoteIndexEntry;
  const idx = (notes: NoteIndexEntry[]): GraphiumIndex => ({
    version: 33,
    updatedAt: "2026-10-01T00:00:00.000Z",
    notes,
  });
  const links = (...ids: string[]) =>
    ids.map((targetNoteId) => ({ targetNoteId, sourceBlockId: "b", type: "derived_from" }));
  const docWith = (...ids: string[]) => makeDoc({ noteLinks: links(...ids) as any });

  it("向きの無いつながりは題つきで出る", () => {
    const extras = collectNoteProvExtras({
      doc: docWith("note-a"),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a", { title: "相手" })]),
    });
    expect(extras.references).toEqual([{ id: "note-a", label: "相手" }]);
  });

  it("題が空なら label は付けない", () => {
    const extras = collectNoteProvExtras({
      doc: docWith("note-a"),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a", { title: "" })]),
    });
    expect(extras.references).toEqual([{ id: "note-a" }]);
  });

  it("派生の子ノート（相手の derivedFromNoteId がこのノート）は出さない", () => {
    const extras = collectNoteProvExtras({
      doc: docWith("child", "note-a"),
      noteId: NOTE_ID,
      noteIndex: idx([entry("child", { derivedFromNoteId: NOTE_ID }), entry("note-a")]),
    });
    expect(extras.references).toEqual([{ id: "note-a", label: "note-a" }]);
  });

  it("索引が無ければ 1 件も出さない", () => {
    expect(collectNoteProvExtras({ doc: docWith("note-a"), noteId: NOTE_ID }).references).toBeUndefined();
    expect(
      collectNoteProvExtras({ doc: docWith("note-a"), noteId: NOTE_ID, noteIndex: null }).references,
    ).toBeUndefined();
  });

  it("索引に無い相手は出さない", () => {
    const extras = collectNoteProvExtras({
      doc: docWith("ghost"),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a")]),
    });
    expect(extras.references).toBeUndefined();
  });

  it("自分自身・空・重複は 1 件にまとまる", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(NOTE_ID, "", "note-a", "note-a"),
      noteId: NOTE_ID,
      noteIndex: idx([entry(NOTE_ID), entry("note-a")]),
    });
    expect(extras.references).toEqual([{ id: "note-a", label: "note-a" }]);
  });

  it("ゴミ箱の相手は出さず、アーカイブの相手は出す", () => {
    const extras = collectNoteProvExtras({
      doc: docWith("trashed", "archived"),
      noteId: NOTE_ID,
      noteIndex: idx([
        entry("trashed", { deletedAt: "2026-10-02T00:00:00.000Z" }),
        entry("archived", { archivedAt: "2026-10-02T00:00:00.000Z" }),
      ]),
    });
    expect(extras.references).toEqual([{ id: "archived", label: "archived" }]);
  });

  it("noteIndex 未指定なら planContext.index を使う", () => {
    const extras = collectNoteProvExtras({
      doc: docWith("note-a"),
      noteId: NOTE_ID,
      planContext: { index: idx([entry("note-a")]), planDocs: new Map() },
    });
    expect(extras.references).toEqual([{ id: "note-a", label: "note-a" }]);
  });
});

describe("collectNoteProvExtras — knowledgeLinks の行き先を見分ける", () => {
  const entry = (noteId: string, over?: Partial<NoteIndexEntry>): NoteIndexEntry =>
    ({
      noteId,
      title: noteId,
      modifiedAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-10-01T00:00:00.000Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
      ...over,
    }) as NoteIndexEntry;
  const idx = (notes: NoteIndexEntry[]): GraphiumIndex => ({
    version: 40,
    updatedAt: "2026-10-01T00:00:00.000Z",
    notes,
  });
  /** @ で入れたときに書かれる reference の記録（行き先だけを変える） */
  const refLink = (targetNoteId: string, over?: Partial<BlockLink>): BlockLink => ({
    id: `k-${targetNoteId}`,
    sourceBlockId: "b1",
    targetBlockId: "",
    type: "reference",
    layer: "knowledge",
    createdBy: "human",
    targetNoteId,
    ...over,
  });
  const blue = (text: string) => ({ type: "text", text, styles: { textColor: "blue" } });
  /** 本文に青い `@ラベル` を持つ段落 */
  const mentionBlock = (...labels: string[]) => ({
    id: "b1",
    type: "paragraph",
    props: {},
    content: labels.flatMap((l) => [blue(`@${l}`), { type: "text", text: " ", styles: {} }]),
    children: [],
  });
  const docWith = (targets: string[], over?: Partial<GraphiumDocument> & { blocks?: any[]; tableMeta?: any }) => {
    const { blocks, tableMeta, ...rest } = over ?? {};
    return makeDoc({
      ...rest,
      page: {
        knowledgeLinks: targets.map((t) => refLink(t)),
        ...(blocks ? { blocks } : {}),
        ...(tableMeta ? { tableMeta } : {}),
      },
    });
  };

  it("@ でつないだふつうのノートは影響にせず、向きの無いつながりに題つきで出す", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["note-a"], { blocks: [mentionBlock("相手")] }),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a", { title: "相手" })]),
    });
    expect(extras.influences).toBeUndefined();
    expect(extras.references).toEqual([{ id: "note-a", label: "相手" }]);
  });

  it("本文に @ が残っていない相手（記録だけが残っている）は、つながりに ID だけで出す（題は付けない）", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["note-a"], { blocks: [mentionBlock("別のノート")] }),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a", { title: "相手" })]),
    });
    expect(extras.influences).toBeUndefined();
    expect(extras.references).toEqual([{ id: "note-a" }]);
  });

  it("@ は表のセル・子ブロック・リンクの中にあっても拾う。別のスタイルで分かれた青い文字はつなげて読む", () => {
    const table = {
      id: "t1",
      type: "table",
      content: { rows: [{ cells: [[blue("@セルの相手")], { type: "tableCell", content: [blue("@セルの相手 2")] }] }] },
      children: [],
    };
    const parent = {
      id: "p1",
      type: "paragraph",
      content: [{ type: "link", href: "#", content: [blue("@リンクの相手")] }],
      children: [
        {
          id: "c1",
          type: "paragraph",
          content: [blue("@子の"), { type: "text", text: "相手", styles: { textColor: "blue", bold: true } }],
          children: [],
        },
      ],
    };
    const extras = collectNoteProvExtras({
      doc: docWith(["n1", "n2", "n3", "n4"], { blocks: [table, parent] }),
      noteId: NOTE_ID,
      noteIndex: idx([
        entry("n1", { title: "セルの相手" }),
        entry("n2", { title: "セルの相手 2" }),
        entry("n3", { title: "リンクの相手" }),
        entry("n4", { title: "子の相手" }),
      ]),
    });
    expect(extras.references).toEqual([
      { id: "n1", label: "セルの相手" },
      { id: "n2", label: "セルの相手 2" },
      { id: "n3", label: "リンクの相手" },
      { id: "n4", label: "子の相手" },
    ]);
  });

  it("表の行に紐付いた相手は、セルの文字が違っていても題つきで出す", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["note-a"], { tableMeta: { t1: { noteLinks: { 合成: "note-a" } } } }),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a", { title: "合成の記録" })]),
    });
    expect(extras.references).toEqual([{ id: "note-a", label: "合成の記録" }]);
  });

  it("noteLinks と knowledgeLinks の両方にある相手は、つながりに 1 件だけ出る（題は noteLinks の規則で付く）", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc({
        noteLinks: [{ targetNoteId: "note-a", sourceBlockId: "b1", type: "derived_from" }],
        page: { knowledgeLinks: [refLink("note-a")] },
      }),
      noteId: NOTE_ID,
      noteIndex: idx([entry("note-a")]),
    });
    expect(extras.influences).toBeUndefined();
    expect(extras.references).toEqual([{ id: "note-a", label: "note-a" }]);
  });

  it("@ で引いた素材の記録は、ナレッジの影響にしない。citedAssetFileIds にあれば素材の影響は 1 件のまま", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["pdf:pdf-1"], { citedAssetFileIds: ["pdf-1"] }),
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "pdf-1", name: "paper.pdf" })],
      noteIndex: idx([]),
    });
    expect(extras.influences).toEqual([{ kind: "asset", id: "pdf-1", type: "pdf", label: "paper.pdf" }]);
    expect(extras.references).toBeUndefined();
  });

  it("citedAssetFileIds に無い素材の記録は、素材の影響として足す（線を落とさない）", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["pdf:pdf-1", "data:d-1", "document:w-1", "image:img-1", "conversation:c-1"]),
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "pdf-1", name: "paper.pdf" }), media({ fileId: "d-1", name: "run.csv", type: "data" as any })],
      noteIndex: idx([]),
    });
    expect(extras.influences).toEqual([
      { kind: "asset", id: "pdf-1", type: "pdf", label: "paper.pdf" },
      { kind: "asset", id: "d-1", type: "data", label: "run.csv" },
      // 素材の索引に無いものは、接頭辞の種類を型にして出す
      { kind: "asset", id: "w-1", type: "document" },
      { kind: "asset", id: "img-1", type: "image" },
      { kind: "asset", id: "c-1", type: "conversation" },
    ]);
  });

  it("索引が無くても、素材の記録は素材の影響として出す", () => {
    const extras = collectNoteProvExtras({ doc: docWith(["pdf:pdf-1"]), noteId: NOTE_ID });
    expect(extras.influences).toEqual([{ kind: "asset", id: "pdf-1", type: "pdf" }]);
  });

  it("素材でない接頭辞（url: / memo: / chat: / shared:）の相手は、今までどおり影響として出す", () => {
    const targets = ["url:https://example.com/a", "memo:m-1", "chat:2026-10-01", "shared:s-1"];
    const extras = collectNoteProvExtras({ doc: docWith(targets), noteId: NOTE_ID, noteIndex: idx([]) });
    expect(extras.influences).toEqual(targets.map((id) => ({ kind: "wiki", id })));
  });

  it("索引でナレッジと分かる相手は、影響のまま（つながりには出さない）", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["wiki-1"]),
      noteId: NOTE_ID,
      noteIndex: idx([entry("wiki-1", { title: "知見", source: "ai", wikiKind: "claim" })]),
    });
    expect(extras.influences).toEqual([{ kind: "wiki", id: "wiki-1" }]);
    expect(extras.references).toBeUndefined();
  });

  it("wikiEntities にある相手は、索引の印にかかわらず影響として出す", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["wiki-1"]),
      noteId: NOTE_ID,
      noteIndex: idx([entry("wiki-1")]),
      wikiEntities: [{ id: "wiki-1", title: "Annealing", kind: "claim", status: "x", generatedAt: "x", model: "m", derivedFromNotes: [] }],
    });
    expect(extras.influences).toEqual([{ kind: "wiki", id: "wiki-1", label: "Annealing" }]);
    expect(extras.references).toBeUndefined();
  });

  it("索引が無い・索引に相手が無いときは見分けられないので、今までどおり影響として出す", () => {
    expect(collectNoteProvExtras({ doc: docWith(["x-1"]), noteId: NOTE_ID }).influences).toEqual([
      { kind: "wiki", id: "x-1" },
    ]);
    const extras = collectNoteProvExtras({ doc: docWith(["ghost"]), noteId: NOTE_ID, noteIndex: idx([entry("note-a")]) });
    expect(extras.influences).toEqual([{ kind: "wiki", id: "ghost" }]);
    expect(extras.references).toBeUndefined();
  });

  it("ゴミ箱のノートと、このノートから派生した子は、影響にもつながりにも出さない", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["trashed", "child", "archived"], { blocks: [mentionBlock("trashed", "child", "archived")] }),
      noteId: NOTE_ID,
      noteIndex: idx([
        entry("trashed", { deletedAt: "2026-10-02T00:00:00.000Z" }),
        entry("child", { derivedFromNoteId: NOTE_ID }),
        entry("archived", { archivedAt: "2026-10-02T00:00:00.000Z" }),
      ]),
    });
    expect(extras.influences).toBeUndefined();
    expect(extras.references).toEqual([{ id: "archived", label: "archived" }]);
  });

  it("noteIndex 未指定なら planContext.index で見分ける", () => {
    const extras = collectNoteProvExtras({
      doc: docWith(["note-a"], { blocks: [mentionBlock("note-a")] }),
      noteId: NOTE_ID,
      planContext: { index: idx([entry("note-a")]), planDocs: new Map() },
    });
    expect(extras.influences).toBeUndefined();
    expect(extras.references).toEqual([{ id: "note-a", label: "note-a" }]);
  });

  it("ナレッジのページの書き出しでは見分けない（出典の引用は、今までどおりすべて影響）", () => {
    const wikiMeta = { kind: "claim", derivedFromNotes: ["note-a", "pdf:pdf-1"], derivedFromChats: [] } as any;
    const extras = collectNoteProvExtras({
      doc: docWith(["note-a", "pdf:pdf-1"], { source: "ai", wikiMeta }),
      noteId: "wiki-9",
      noteIndex: idx([entry("note-a")]),
    });
    expect(extras.influences).toEqual([
      { kind: "wiki", id: "note-a" },
      { kind: "wiki", id: "pdf:pdf-1" },
    ]);
    expect(extras.references).toBeUndefined();
  });

  it("書き出しまで通すと、@ したノートは dcterms:references だけに出て、素材の ID を持つノートの控えは出ない", () => {
    const doc = makeDoc({
      citedAssetFileIds: ["pdf-1"],
      noteLinks: [{ targetNoteId: "note-a", sourceBlockId: "b1", type: "derived_from" }],
      page: {
        blocks: [mentionBlock("相手", "いまも本文にある")],
        knowledgeLinks: [
          refLink("note-a"),
          refLink("note-b"),
          refLink("note-c"),
          refLink("pdf:pdf-1"),
          refLink("data:d-9"),
          refLink("wiki-1", { targetNoteTitle: "知見" }),
        ],
      },
    });
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "pdf-1", name: "paper.pdf" })],
      noteIndex: idx([
        entry("note-a", { title: "相手" }),
        entry("note-b", { title: "いまも本文にある" }),
        entry("note-c", { title: "本文から消した相手" }),
        entry("wiki-1", { title: "知見", source: "ai", wikiKind: "claim" }),
      ]),
    });
    const page = doc.pages[0];
    const provDoc = generateProvDocument({ blocks: page.blocks, labels: new Map(Object.entries(page.labels)), links: [] });
    const out = buildNoteProvJsonLd({ provDoc, title: doc.title, noteId: NOTE_ID, page, extras });
    const byId = new Map(out["@graph"].map((n) => [n["@id"], n]));
    const note = byId.get("graphium:note/note-1")!;
    const refs = (key: string): string[] => ((note[key] as { "@id": string }[] | undefined) ?? []).map((r) => r["@id"]);
    expect(refs("dcterms:references")).toEqual(["graphium:note/note-a", "graphium:note/note-b", "graphium:note/note-c"]);
    expect(refs("prov:wasInfluencedBy")).toEqual(["graphium:pdf/pdf-1", "graphium:data/d-9", "graphium:note/wiki-1"]);
    // 本文に @ が残っている相手は題つき、本文から消した相手は ID のまま（題を書き出さない）
    expect(JSON.stringify(byId.get("graphium:note/note-a"))).toContain("相手");
    expect(JSON.stringify(byId.get("graphium:note/note-b"))).toContain("いまも本文にある");
    expect(JSON.stringify(byId.get("graphium:note/note-c"))).not.toContain("本文から消した相手");
    // 素材の @ の記録（"pdf:pdf-1"）を ID に持つ「ノートの控え」は作られない
    const ids = [...byId.keys()];
    expect(ids.filter((id) => typeof id === "string" && id.startsWith("graphium:note/pdf"))).toEqual([]);
    expect(ids.filter((id) => typeof id === "string" && id.startsWith("graphium:note/data"))).toEqual([]);
  });
});

describe("collectNoteProvExtras → buildNoteProvJsonLd（結合）", () => {
  it("集めた extras をそのまま渡して書き出せる", () => {
    const doc = makeDoc({
      noteContexts: ["材料X"],
      sourceUrl: "https://example.com/p",
      citedAssetFileIds: ["pdf-1"],
      page: {
        blocks: [
          { id: "h1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "焼成", styles: {} }], children: [] },
        ],
        labels: { h1: "procedure" },
      },
    });
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "pdf-1", name: "paper.pdf" })],
      captureIndex: captureIndex([
        capture({ id: "m1", text: "引用\n\n— paper.pdf", createdBy: "y@example.com", sourceAsset: { fileId: "pdf-1", type: "pdf", pageNumber: 1 } }),
      ]),
      identity: { name: "山田", email: "y@example.com" },
    });
    const page = doc.pages[0];
    const provDoc = generateProvDocument({ blocks: page.blocks, labels: new Map(Object.entries(page.labels)), links: [] });
    const out = buildNoteProvJsonLd({ provDoc, title: doc.title, noteId: NOTE_ID, page, extras });
    const ids = out["@graph"].map((n) => n["@id"]);
    expect(ids).toContain("graphium:note/note-1");
    expect(ids).toContain("graphium:folder/%E6%9D%90%E6%96%99X");
    expect(ids).toContain("graphium:memo/m1");
    expect(ids).toContain("graphium:pdf/pdf-1");
    const memo = out["@graph"].find((n) => n["@id"] === "graphium:memo/m1")!;
    expect(memo["oa:motivatedBy"]).toHaveLength(2);
  });
});

describe("collectNoteProvExtras — 順序非依存と接頭辞（レビュー指摘）", () => {
  const mediaIndex = () =>
    new Map([
      ["pdf-1", media({ fileId: "pdf-1" })],
      ["pdf-2", media({ fileId: "pdf-2" })],
    ]);
  const caps = () => [
    capture({ id: "own", sourceNote: { fileId: NOTE_ID }, sourceAsset: { fileId: "pdf-1", type: "pdf" } }),
    // 他ノートで書かれた pdf-1 のメモ。ノート自体は pdf-1 を参照していない
    capture({ id: "stray", createdBy: "x@example.com", sourceAsset: { fileId: "pdf-1", type: "pdf" } }),
    capture({ id: "other", sourceAsset: { fileId: "pdf-2", type: "pdf" } }),
  ];

  it("captures の並びを逆にしても採否が同じ。メモ経由の素材はメモの採否に連鎖しない", () => {
    const run = (captures: CaptureEntry[]) =>
      collectNoteProvExtras({
        doc: makeDoc(),
        noteId: NOTE_ID,
        mediaIndex: mediaIndex(),
        captureIndex: captureIndex(captures),
      });
    const a = run(caps());
    const b = run(caps().reverse());
    expect(a.memos!.map((m) => m.id)).toEqual(["own"]);
    expect(b.memos!.map((m) => m.id)).toEqual(["own"]);
    // 採用メモの出典素材は assets には添える
    expect(a.assets!.map((x) => x.fileId)).toEqual(["pdf-1"]);
    expect(b.assets!.map((x) => x.fileId)).toEqual(["pdf-1"]);
  });

  it("wiki: 接頭辞付きで保存されたメモ・素材の usedIn も照合できる", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc(),
      noteId: "wiki:abc",
      mediaIndex: [
        media({
          fileId: "pdf-1",
          usedIn: [{ noteId: "abc", noteTitle: "n", blockId: "b" } as any],
        }),
      ],
      captureIndex: captureIndex([
        capture({ id: "own", sourceNote: { fileId: "wiki:abc" } }),
        capture({ id: "used", usedIn: [{ noteId: "wiki:abc", noteTitle: "n", insertedAt: "2026-10-02T00:00:00Z" }] }),
        capture({ id: "ofasset", sourceAsset: { fileId: "pdf-1", type: "pdf" } }),
        capture({ id: "stray", sourceNote: { fileId: "wiki:zzz" } }),
      ]),
    });
    expect(extras.memos!.map((m) => m.id)).toEqual(["own", "used", "ofasset"]);
    expect(extras.assets!.map((a) => a.fileId)).toEqual(["pdf-1"]);
  });
});

describe("リンクした素材（link 付きの url 素材）の来歴への書き出し", () => {
  // リンクした素材は置き場の id と相対パス・大きさ・更新日時だけを出す。履歴と絶対パスは出さない
  it("引用したノートの書き出しに placeId・relPath・大きさ・更新日時が入り、絶対パスは入らない", () => {
    const mtimeMs = Date.UTC(2026, 10, 1, 9, 30, 0);
    const doc = makeDoc({ citedAssetFileIds: ["lk1"] });
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      mediaIndex: [
        media({
          fileId: "lk1",
          type: "url",
          name: "測定.xlsx",
          mimeType: "text/x-uri",
          url: "graphium-place://place-1/%E6%B8%AC%E5%AE%9A/%E6%B8%AC%E5%AE%9A.xlsx",
          urlMeta: { domain: "共有ドライブ", description: "測定/測定.xlsx" },
          link: {
            placeId: "place-1",
            relPath: "測定/測定.xlsx",
            size: 1234,
            mtimeMs,
            recordedAt: "2026-11-02T00:00:00.000Z",
            history: [{ size: 1, mtimeMs: 1, recordedAt: "2026-10-01T00:00:00.000Z" }],
          },
        }),
      ],
    });
    expect(extras.assets![0].link).toEqual({
      placeId: "place-1",
      relPath: "測定/測定.xlsx",
      size: 1234,
      mtimeMs,
      recordedAt: "2026-11-02T00:00:00.000Z",
    });
    const page = doc.pages[0];
    const provDoc = generateProvDocument({ blocks: page.blocks, labels: new Map(Object.entries(page.labels)), links: [] });
    const out = buildNoteProvJsonLd({ provDoc, title: doc.title, noteId: NOTE_ID, page, extras });
    const node = out["@graph"].find((n) => n["graphium:placeId"] === "place-1")!;
    expect(node["graphium:relPath"]).toBe("測定/測定.xlsx");
    expect(node["graphium:fileSize"]).toBe(1234);
    expect(node["graphium:fileModified"]).toEqual({ "@value": new Date(mtimeMs).toISOString(), "@type": "xsd:dateTime" });
    const text = JSON.stringify(out);
    expect(text).not.toContain("history");
    expect(text).not.toMatch(/\/Users\/|[A-Z]:\\\\/);
  });

  it("link の無い素材には placeId 等を足さない", () => {
    const extras = collectNoteProvExtras({
      doc: makeDoc({ citedAssetFileIds: ["a1"] }),
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "a1" })],
    });
    expect(extras.assets![0].link).toBeUndefined();
  });
});

describe("collectNoteProvExtras — リンクした素材の控えが細工されていても書き出せる", () => {
  const url = "graphium-place://p1/a.xlsx";
  const goodLink = { placeId: "p1", relPath: "a.xlsx", size: 10, mtimeMs: 1700000000000, recordedAt: "x" };
  const build = (over: Partial<MediaIndexEntry>) => {
    const doc = makeDoc({ citedAssetFileIds: ["l1"] });
    const extras = collectNoteProvExtras({
      doc,
      noteId: NOTE_ID,
      mediaIndex: [media({ fileId: "l1", type: "url", name: "a.xlsx", url, mimeType: "", ...over })],
    });
    const page = doc.pages[0];
    const provDoc = generateProvDocument({ blocks: page.blocks, labels: new Map(), links: [] });
    const out = buildNoteProvJsonLd({ provDoc, title: doc.title, noteId: NOTE_ID, page, extras });
    return { extras, node: out["@graph"].find((n) => n["graphium:sourceKind"] === "url") as Record<string, unknown> | undefined };
  };

  it("正しい控えは出る", () => {
    const { node } = build({ link: goodLink });
    expect(node?.["graphium:placeId"]).toBe("p1");
    expect(node?.["graphium:fileModified"]).toBeDefined();
  });

  it.each([
    ["mtimeMs が範囲外", { ...goodLink, mtimeMs: 1e300 }],
    ["size が負", { ...goodLink, size: -1 }],
    ["控えが空", {}],
    ["URL と控えが食い違う", { ...goodLink, relPath: "other.xlsx" }],
  ])("%s: 落ちず、控えの項目を出さない", (_n, link) => {
    const { extras, node } = build({ link: link as never });
    expect(extras.assets?.[0]?.link).toBeUndefined();
    expect(node?.["graphium:fileModified"]).toBeUndefined();
    expect(node?.["graphium:placeId"]).toBeUndefined();
  });
});

describe("素材の派生元（prov:wasDerivedFrom）の書き出し", () => {
  const linkedRaw = (over: Partial<MediaIndexEntry> = {}) =>
    media({
      fileId: "raw1",
      type: "url",
      name: "raw.csv",
      mimeType: "text/x-uri",
      url: "graphium-place://p1/raw/raw.csv",
      link: { placeId: "p1", relPath: "raw/raw.csv", size: 4_000_000_000, mtimeMs: 1700000000000, recordedAt: "2026-11-01T00:00:00.000Z" },
      ...over,
    });
  const run = (mediaIndex: MediaIndexEntry[]) => {
    const doc = makeDoc({ citedAssetFileIds: ["sum1"] });
    const extras = collectNoteProvExtras({ doc, noteId: NOTE_ID, mediaIndex });
    const page = doc.pages[0];
    const provDoc = generateProvDocument({ blocks: page.blocks, labels: new Map(), links: [] });
    const out = buildNoteProvJsonLd({ provDoc, title: doc.title, noteId: NOTE_ID, page, extras });
    const graph = out["@graph"] as Record<string, any>[];
    return { extras, graph, sum: graph.find((n) => n["@id"] === "graphium:data/sum1") };
  };

  it("元データに指定したリンクした素材が wasDerivedFrom で出て、親のノードに置き場の情報が付く", () => {
    const { extras, graph, sum } = run([
      media({ fileId: "sum1", type: "data", name: "summary.csv", mimeType: "text/csv", derivedFromAssets: ["raw1"] }),
      linkedRaw(),
    ]);
    expect(extras.assets!.map((a) => a.fileId).sort()).toEqual(["raw1", "sum1"]);
    const parentIri = "graphium:url/graphium-place%3A%2F%2Fp1%2Fraw%2Fraw.csv";
    expect(sum!["prov:wasDerivedFrom"]).toEqual([{ "@id": parentIri }]);
    const parent = graph.find((n) => n["@id"] === parentIri)!;
    expect(parent["graphium:placeId"]).toBe("p1");
    expect(parent["graphium:relPath"]).toBe("raw/raw.csv");
    expect(parent["graphium:fileSize"]).toBe(4_000_000_000);
  });

  it("素材の索引に無い親は出さない", () => {
    const { graph, sum } = run([
      media({ fileId: "sum1", type: "data", name: "summary.csv", mimeType: "text/csv", derivedFromAssets: ["gone"] }),
    ]);
    expect(sum!["prov:wasDerivedFrom"]).toBeUndefined();
    expect(JSON.stringify(graph)).not.toContain("gone");
  });

  it("リンクしていない親（抽出画像の元 PDF など）は来歴に増やさない", () => {
    const mediaIndex = [
      media({ fileId: "img1", type: "data", name: "summary.csv", mimeType: "text/csv", derivedFromAssets: ["pdf1"] }),
      media({ fileId: "pdf1", type: "pdf", name: "secret-paper.pdf", mimeType: "application/pdf" }),
    ];
    const extras = collectNoteProvExtras({ doc: makeDoc({ citedAssetFileIds: ["img1"] }), noteId: NOTE_ID, mediaIndex });
    expect(extras.assets!.map((a) => a.fileId)).toEqual(["img1"]);
    expect(extras.assets![0].derivedFrom).toBeUndefined();
  });

  it("includeSourceData: false（読める写し）では元データの名前も場所も出さない", () => {
    const linkedRaw = media({
      fileId: "raw1",
      type: "url",
      name: "raw.csv",
      url: "graphium-place://p1/raw/raw.csv",
      link: { placeId: "p1", relPath: "raw/raw.csv", size: 4_000_000_000, mtimeMs: 1000, recordedAt: "2026-11-19T00:00:00.000Z" },
    });
    const mediaIndex = [
      media({ fileId: "sum1", type: "data", name: "summary.csv", mimeType: "text/csv", derivedFromAssets: ["raw1"] }),
      linkedRaw,
    ];
    const extras = collectNoteProvExtras({
      doc: makeDoc({ citedAssetFileIds: ["sum1"] }),
      noteId: NOTE_ID,
      mediaIndex,
      includeSourceData: false,
    });
    expect(extras.assets!.map((a) => a.fileId)).toEqual(["sum1"]);
    expect(JSON.stringify(extras.assets)).not.toContain("raw.csv");
  });

  it("親が無い素材には wasDerivedFrom を足さない", () => {
    const { sum } = run([media({ fileId: "sum1", type: "data", name: "summary.csv", mimeType: "text/csv" })]);
    expect(sum!["prov:wasDerivedFrom"]).toBeUndefined();
  });

  it("派生元が循環していても止まり、リンクしていない親はたどらない", () => {
    const { graph } = run([
      media({ fileId: "sum1", type: "data", mimeType: "text/csv", derivedFromAssets: ["mid", "raw1"] }),
      media({ fileId: "mid", type: "data", mimeType: "text/csv", derivedFromAssets: ["sum1"] }),
      linkedRaw(),
    ]);
    const ids = graph.map((n) => n["@id"]);
    expect(ids).not.toContain("graphium:data/mid");
    expect(ids.some((i) => String(i).startsWith("graphium:url/"))).toBe(true);
  });
});
