// buildIndexEntry / updateIndexEntry / removeIndexEntry のユニットテスト

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  blockLabelsForNames,
  buildIndexEntry,
  tryBuildIndexEntry,
  updateIndexEntry,
  removeIndexEntry,
  ensureIndex,
  partitionWikiFilesForIndex,
  extractBlockText,
  hasRecordedTranscript,
  INDEX_SCHEMA_VERSION,
  findIncomingReferences,
  findIncomingReferencesMap,
  readIndexFileOrUnreadable,
  saveIndexFile,
  setIndexWriteBlocked,
  withStoredFlags,
  type GraphiumIndex,
  type NoteIndexEntry,
} from "./index-file";
import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import type { DocumentProvenance, EditActivityType } from "../document-provenance/types";
import { getActiveProvider, registerProvider, setActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";

// テスト用のモック GraphiumDocument を構築するヘルパー
function mockDoc(overrides: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 2,
    title: "テストノート",
    pages: [
      {
        id: "page-1",
        title: "Main",
        blocks: [
          {
            id: "b1",
            type: "heading",
            props: { level: 2 },
            content: [{ type: "text", text: "背景" }],
          },
          {
            id: "b2",
            type: "paragraph",
            content: [{ type: "text", text: "段落内容" }],
          },
          {
            id: "b3",
            type: "heading",
            props: { level: 3 },
            content: [{ type: "text", text: "サブセクション" }],
          },
        ],
        labels: { b2: "entity:sample" },
        provLinks: [
          {
            id: "link-1",
            sourceBlockId: "b2",
            targetBlockId: "bA1",
            type: "derived_from",
            layer: "prov",
            createdBy: "human",
            targetNoteId: "note-A",
          },
        ],
        knowledgeLinks: [
          {
            id: "link-2",
            sourceBlockId: "b2",
            targetBlockId: "bA1",
            type: "reference",
            layer: "knowledge",
            createdBy: "human",
            targetNoteId: "note-B",
          },
        ],
        indexTables: {
          "table-1": { "Sample-001": "note-C", "Sample-002": "note-D" },
        },
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-03-31T00:00:00Z",
    ...overrides,
  };
}

function mockFile(id = "file-1"): GraphiumFile {
  return {
    id,
    name: "テストノート.graphium.json",
    modifiedTime: "2026-03-31T12:00:00Z",
    createdTime: "2026-01-01T00:00:00Z",
  };
}

function mockIndex(notes: NoteIndexEntry[] = []): GraphiumIndex {
  return {
    version: 1,
    updatedAt: "2026-03-30T00:00:00Z",
    notes,
  };
}

describe("buildIndexEntry", () => {
  it("noteLinks 由来の線に via: noteLink を付け、derivedFromNoteId を写す（v33）", () => {
    const entry = buildIndexEntry(
      "file-1",
      mockDoc({
        derivedFromNoteId: "parent",
        noteLinks: [{ targetNoteId: "other", sourceBlockId: "b1", type: "derived_from" }],
      }),
    );
    expect(entry.derivedFromNoteId).toBe("parent");
    // 派生元への線（derivedFromNoteId 由来）は印なし、noteLinks 由来は印つき
    expect(entry.outgoingLinks).toEqual(
      expect.arrayContaining([
        { targetNoteId: "parent", layer: "prov" },
        { targetNoteId: "other", targetBlockId: "b1", layer: "prov", via: "noteLink" },
      ]),
    );
    expect(buildIndexEntry("file-2", mockDoc()).derivedFromNoteId).toBeUndefined();
  });

  it("ノートの種類（kind）を写す。無い旧ノートは旧予約フォルダで読み替える（v37）", () => {
    expect(buildIndexEntry("n", mockDoc({ kind: "plan" })).kind).toBe("plan");
    expect(buildIndexEntry("n", mockDoc({ kind: "note", noteContexts: ["計画"] })).kind).toBe("note");
    expect(buildIndexEntry("n", mockDoc({ noteContexts: ["計画"] })).kind).toBe("plan");
    expect(buildIndexEntry("n", mockDoc({ noteContexts: ["焼結"] })).kind).toBe("note");
    // ナレッジのページは種類を持たない
    expect(
      buildIndexEntry("n", mockDoc({ wikiMeta: { kind: "claim" } as GraphiumDocument["wikiMeta"] })).kind,
    ).toBeUndefined();
  });

  it("資料の日付（sourceDate）を写す。保存形でない値は写さない（v38）", () => {
    expect(buildIndexEntry("n", mockDoc({ sourceDate: "2012-03" })).sourceDate).toBe("2012-03");
    expect(buildIndexEntry("n", mockDoc({ sourceDate: "2012" })).sourceDate).toBe("2012");
    expect(buildIndexEntry("n", mockDoc({ sourceDate: "2012/03" })).sourceDate).toBeUndefined();
    expect(buildIndexEntry("n", mockDoc()).sourceDate).toBeUndefined();
    // 作成日時は資料の日付に引きずられない
    const entry = buildIndexEntry("n", mockDoc({ sourceDate: "2012-03", createdAt: "2026-11-22T00:00:00Z" }));
    expect(entry.createdAt).toBe("2026-11-22T00:00:00Z");
  });

  it("共有エントリの id（sharedEntryId）を写す。提案として共有しているノートは写さない（v39）", () => {
    const ref = (type: "note" | "knowledge" | "proposal") => ({ id: "s-1", type, sharedAt: "2026-11-24T00:00:00Z", hash: "h" });
    expect(buildIndexEntry("n", mockDoc({ sharedRef: ref("note") })).sharedEntryId).toBe("s-1");
    expect(buildIndexEntry("n", mockDoc({ sharedRef: ref("knowledge") })).sharedEntryId).toBe("s-1");
    expect(buildIndexEntry("n", mockDoc({ sharedRef: ref("proposal") })).sharedEntryId).toBeUndefined();
    expect(buildIndexEntry("n", mockDoc()).sharedEntryId).toBeUndefined();
  });

  it("templateFrom を種類 + id にして写す（v34）", () => {
    const from = (extra: object) =>
      buildIndexEntry("n", mockDoc({ templateFrom: { title: "T", usedAt: "2026-11-01T00:00:00Z", ...extra } })).templateFrom;
    expect(from({ sharedId: "s1", hash: "h" })).toEqual({ kind: "shared", id: "s1" });
    expect(from({ userTemplateId: "u1" })).toEqual({ kind: "user", id: "u1" });
    expect(from({ officialTemplateId: "plan" })).toEqual({ kind: "official", id: "plan" });
    // id がひとつも無い・templateFrom 自体が無いノートは空のまま
    expect(from({})).toBeUndefined();
    expect(buildIndexEntry("n", mockDoc()).templateFrom).toBeUndefined();
  });

  it("録音済みの文字起こしブロックがあれば hasRecording を true にする（v35）", () => {
    const withBlocks = (blocks: object[]) =>
      buildIndexEntry("n", mockDoc({ pages: [{ id: "p", title: "Main", blocks }] as GraphiumDocument["pages"] })).hasRecording;
    expect(withBlocks([{ id: "t", type: "meetingTranscript", props: { fileId: "f1" } }])).toBe(true);
    expect(withBlocks([{ id: "t", type: "meetingTranscript", props: { fileId: "", recordingId: "" } }])).toBeUndefined();
    expect(buildIndexEntry("n", mockDoc()).hasRecording).toBeUndefined();
  });

  it("見出し（level 2, 3）を抽出する", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    expect(entry.headings).toHaveLength(2);
    expect(entry.headings[0]).toEqual({
      blockId: "b1",
      text: "背景",
      level: 2,
    });
    expect(entry.headings[1]).toEqual({
      blockId: "b3",
      text: "サブセクション",
      level: 3,
    });
  });

  it("level 1 の見出しは含めない", () => {
    const doc = mockDoc({
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks: [
            {
              id: "h1",
              type: "heading",
              props: { level: 1 },
              content: [{ type: "text", text: "タイトル" }],
            },
          ],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    });
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.headings).toHaveLength(0);
  });

  it("ラベルを抽出する", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    expect(entry.labels).toHaveLength(1);
    expect(entry.labels[0]).toEqual({
      blockId: "b2",
      label: "entity:sample",
      preview: "段落内容",
    });
  });

  it("provLinks からの出力リンクを抽出する", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    const provLinks = entry.outgoingLinks.filter((l) => l.layer === "prov" && l.targetNoteId === "note-A");
    expect(provLinks).toHaveLength(1);
    expect(provLinks[0].targetBlockId).toBe("bA1");
  });

  it("knowledgeLinks からの出力リンクを抽出する", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    const kLinks = entry.outgoingLinks.filter((l) => l.layer === "knowledge" && l.targetNoteId === "note-B");
    expect(kLinks).toHaveLength(1);
  });

  it("indexTables からの出力リンクを抽出する", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    const tableLinks = entry.outgoingLinks.filter(
      (l) => l.targetNoteId === "note-C" || l.targetNoteId === "note-D",
    );
    expect(tableLinks).toHaveLength(2);
    expect(tableLinks.every((l) => l.layer === "knowledge")).toBe(true);
  });

  it("tableMeta.noteLinks からの出力リンクを抽出する", () => {
    const doc = mockDoc();
    doc.pages[0].indexTables = undefined;
    doc.pages[0].tableMeta = {
      "table-1": {
        columns: { 名前: ["note-link"] },
        noteLinks: { "Sample-001": "note-C", "Sample-002": "note-D" },
      },
    };
    const entry = buildIndexEntry("file-1", doc);
    const tableLinks = entry.outgoingLinks.filter(
      (l) => l.targetNoteId === "note-C" || l.targetNoteId === "note-D",
    );
    expect(tableLinks).toHaveLength(2);
    expect(tableLinks.every((l) => l.layer === "knowledge")).toBe(true);
  });

  it("tableMeta があれば旧 indexTables は読まない（二重計上しない）", () => {
    const doc = mockDoc();
    doc.pages[0].tableMeta = {
      "table-1": { noteLinks: { "Sample-001": "note-C" } },
    };
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.outgoingLinks.filter((l) => l.targetNoteId === "note-C")).toHaveLength(1);
    expect(entry.outgoingLinks.filter((l) => l.targetNoteId === "note-D")).toHaveLength(0);
  });

  it("derivedFromNoteId を prov リンクとして含める", () => {
    const doc = mockDoc({ derivedFromNoteId: "note-parent" });
    const entry = buildIndexEntry("file-1", doc);
    const derived = entry.outgoingLinks.filter(
      (l) => l.targetNoteId === "note-parent" && l.layer === "prov",
    );
    expect(derived).toHaveLength(1);
  });

  it("noteLinks を prov リンクとして含める", () => {
    const doc = mockDoc({
      noteLinks: [
        { targetNoteId: "note-linked", sourceBlockId: "b1", type: "derived_from" },
      ],
    });
    const entry = buildIndexEntry("file-1", doc);
    const noteLinks = entry.outgoingLinks.filter(
      (l) => l.targetNoteId === "note-linked" && l.layer === "prov",
    );
    expect(noteLinks).toHaveLength(1);
    expect(noteLinks[0].targetBlockId).toBe("b1");
  });

  it("更新日はファイルの更新時刻ではなくノートの更新日時を使用し、ファイルの時刻は fileModifiedAt に持つ", () => {
    // 幅だけの一括書き換え・コピー・同期でファイルの更新時刻だけが進んだ状態
    const file = mockFile("file-1");
    const doc = mockDoc();
    const entry = buildIndexEntry("file-1", doc, file);
    expect(entry.modifiedAt).toBe(doc.modifiedAt);
    expect(entry.fileModifiedAt).toBe(file.modifiedTime);
    // 保存時の差分更新（file なし）と更新日が同じになり、保存で並びが動かない
    expect(buildIndexEntry("file-1", doc).modifiedAt).toBe(entry.modifiedAt);
  });

  it("ノートに更新日時が無い・日時として読めないときだけファイルの更新時刻で補う", () => {
    const file = mockFile("file-1");
    for (const broken of ["", "not-a-date", undefined]) {
      const doc = mockDoc({ modifiedAt: broken as unknown as string });
      const entry = buildIndexEntry("file-1", doc, file);
      expect(entry.modifiedAt).toBe(file.modifiedTime);
      expect(entry.fileModifiedAt).toBe(file.modifiedTime);
    }
  });

  it("file が無いときの fileModifiedAt は索引を作った時刻になる（保存直後のメモリ上の更新）", () => {
    const before = Date.now();
    const entry = buildIndexEntry("file-1", mockDoc());
    const t = new Date(entry.fileModifiedAt as string).getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
  });

  it("作成日はファイルの作成時刻ではなくノートの作成日を使用する", () => {
    // コピー・同期・復元でファイルの作成時刻だけがその時刻に変わった状態
    const file = { ...mockFile("file-1"), createdTime: "2026-09-29T04:52:06Z" };
    const doc = mockDoc();
    const entry = buildIndexEntry("file-1", doc, file);
    expect(entry.createdAt).toBe(doc.createdAt);
    // 保存時の差分更新（file なし）と同じ値になり、保存で並びが動かない
    expect(buildIndexEntry("file-1", doc).createdAt).toBe(entry.createdAt);
  });

  it("ノートに作成日が無いときだけファイルの作成時刻で補う", () => {
    const file = mockFile("file-1");
    const entry = buildIndexEntry("file-1", mockDoc({ createdAt: "" }), file);
    expect(entry.createdAt).toBe(file.createdTime);
  });

  it("file が未指定なら doc の日時を使用する", () => {
    const doc = mockDoc();
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.modifiedAt).toBe(doc.modifiedAt);
    expect(entry.createdAt).toBe(doc.createdAt);
  });

  it("noteId と title を正しく設定する", () => {
    const entry = buildIndexEntry("my-note-id", mockDoc());
    expect(entry.noteId).toBe("my-note-id");
    expect(entry.title).toBe("テストノート");
  });

  it("pages が空の場合も安全に動作する", () => {
    const doc = mockDoc({ pages: [] });
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.headings).toHaveLength(0);
    expect(entry.labels).toHaveLength(0);
    expect(entry.outgoingLinks).toHaveLength(0);
  });

  // Phase D-3-α: インラインハイライト + メディアインラインラベルの集計
  it("inline style ハイライトを (blockId, label, text, entityId) の単位でエントリ化する", () => {
    const doc = mockDoc({
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks: [
            {
              id: "p1",
              type: "paragraph",
              content: [
                { type: "text", text: "NaCl", styles: { inlineMaterial: "ent_nacl" } },
                { type: "text", text: " を使う", styles: {} },
                { type: "text", text: "ピペット", styles: { inlineTool: "ent_pip" } },
              ],
            },
          ],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    });
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.inlineLabels).toBeDefined();
    expect(entry.inlineLabels).toEqual(
      expect.arrayContaining([
        { blockId: "p1", label: "material", text: "NaCl", entityId: "ent_nacl" },
        { blockId: "p1", label: "tool", text: "ピペット", entityId: "ent_pip" },
      ]),
    );
  });

  it("同 (label, entityId) の連続ハイライトはブロック内で text を連結する", () => {
    const doc = mockDoc({
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks: [
            {
              id: "p1",
              type: "paragraph",
              content: [
                { type: "text", text: "Na", styles: { inlineMaterial: "ent_x" } },
                { type: "text", text: "Cl", styles: { inlineMaterial: "ent_x" } },
              ],
            },
          ],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    });
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.inlineLabels).toEqual([
      { blockId: "p1", label: "material", text: "NaCl", entityId: "ent_x" },
    ]);
  });

  it("mediaInlineLabels (Phase D-3-β サイドストア) も inlineLabels にエントリ化する", () => {
    const doc = mockDoc({
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks: [
            { id: "img-1", type: "image", props: { url: "x.png", name: "diagram.png" }, content: undefined },
          ],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
          mediaInlineLabels: {
            "img-1": { label: "output", entityId: "ent_x" },
          },
        },
      ],
    });
    const entry = buildIndexEntry("file-1", doc);
    expect(entry.inlineLabels).toContainEqual({
      blockId: "img-1",
      label: "output",
      text: "diagram.png",
      entityId: "ent_x",
    });
  });

  it("インラインラベルがゼロなら inlineLabels は undefined のまま", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    expect(entry.inlineLabels).toBeUndefined();
  });
});

describe("updateIndexEntry", () => {
  it("既存エントリを置換する", () => {
    const existingEntry: NoteIndexEntry = {
      noteId: "file-1",
      title: "古いタイトル",
      modifiedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
    };
    const index = mockIndex([existingEntry]);
    const doc = mockDoc({ title: "新しいタイトル" });

    const updated = updateIndexEntry(index, "file-1", doc);
    expect(updated.notes).toHaveLength(1);
    expect(updated.notes[0].title).toBe("新しいタイトル");
  });

  it("存在しないエントリは新規追加される", () => {
    const existingEntry: NoteIndexEntry = {
      noteId: "file-existing",
      title: "既存ノート",
      modifiedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
    };
    const index = mockIndex([existingEntry]);
    const doc = mockDoc({ title: "新規ノート" });

    const updated = updateIndexEntry(index, "file-new", doc);
    expect(updated.notes).toHaveLength(2);
    expect(updated.notes.find((n) => n.noteId === "file-new")?.title).toBe("新規ノート");
    expect(updated.notes.find((n) => n.noteId === "file-existing")?.title).toBe("既存ノート");
  });

  it("保存でメモリ上の索引を更新すると modifiedAt（doc 由来）と fileModifiedAt（今の時刻）の両方が進む", () => {
    const existingEntry: NoteIndexEntry = {
      noteId: "file-1",
      title: "古いタイトル",
      modifiedAt: "2026-01-01T00:00:00Z",
      fileModifiedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
    };
    const doc = mockDoc({ modifiedAt: "2026-10-01T10:00:00Z" });
    const before = Date.now();
    const updated = updateIndexEntry(mockIndex([existingEntry]), "file-1", doc);
    const entry = updated.notes[0];
    expect(entry.modifiedAt).toBe("2026-10-01T10:00:00Z");
    expect(new Date(entry.fileModifiedAt as string).getTime()).toBeGreaterThanOrEqual(before);
  });

  it("updatedAt を更新する", () => {
    const index = mockIndex([]);
    const doc = mockDoc();
    const updated = updateIndexEntry(index, "file-1", doc);
    // updatedAt は mockIndex の値よりも新しいはず
    expect(new Date(updated.updatedAt).getTime()).toBeGreaterThan(
      new Date(index.updatedAt).getTime(),
    );
  });
});

describe("removeIndexEntry", () => {
  it("noteId に一致するエントリを除去する", () => {
    const entries: NoteIndexEntry[] = [
      {
        noteId: "file-1",
        title: "ノート1",
        modifiedAt: "2026-01-01T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
        headings: [],
        labels: [],
        outgoingLinks: [],
      },
      {
        noteId: "file-2",
        title: "ノート2",
        modifiedAt: "2026-02-01T00:00:00Z",
        createdAt: "2026-02-01T00:00:00Z",
        headings: [],
        labels: [],
        outgoingLinks: [],
      },
    ];
    const index = mockIndex(entries);

    const updated = removeIndexEntry(index, "file-1");
    expect(updated.notes).toHaveLength(1);
    expect(updated.notes[0].noteId).toBe("file-2");
  });

  it("存在しない noteId を指定しても他のエントリに影響しない", () => {
    const entries: NoteIndexEntry[] = [
      {
        noteId: "file-1",
        title: "ノート1",
        modifiedAt: "2026-01-01T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
        headings: [],
        labels: [],
        outgoingLinks: [],
      },
    ];
    const index = mockIndex(entries);

    const updated = removeIndexEntry(index, "non-existent");
    expect(updated.notes).toHaveLength(1);
    expect(updated.notes[0].noteId).toBe("file-1");
  });

  it("updatedAt を更新する", () => {
    const index = mockIndex([]);
    const updated = removeIndexEntry(index, "any-id");
    expect(new Date(updated.updatedAt).getTime()).toBeGreaterThan(
      new Date(index.updatedAt).getTime(),
    );
  });

  it("元のインデックスを変更しない（イミュータブル）", () => {
    const entries: NoteIndexEntry[] = [
      {
        noteId: "file-1",
        title: "ノート1",
        modifiedAt: "2026-01-01T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
        headings: [],
        labels: [],
        outgoingLinks: [],
      },
    ];
    const index = mockIndex(entries);
    const originalNotes = [...index.notes];

    removeIndexEntry(index, "file-1");
    // 元の index.notes は変更されていないこと
    expect(index.notes).toEqual(originalNotes);
  });
});

describe("ensureIndex の archivedAt / deletedAt 保持", () => {
  // ensureIndex は保存時に writeAppData を呼ぶだけなので、ノーオペのモックで足りる。
  // loadFile は docCache を事前投入しておけば呼ばれない。
  const mockProvider = {
    id: "test-mem",
    writeAppData: async () => {},
    readAppData: async () => null,
    loadFile: async () => {
      throw new Error("loadFile should not be called when docCache is pre-populated");
    },
  } as unknown as StorageProvider;
  registerProvider(mockProvider);
  setActiveProvider("test-mem");

  // ノートが「stale」になる（ファイルの modifiedTime > index の fileModifiedAt + 1s）と、
  // ensureIndex は buildIndexEntry で作り直す。archivedAt / deletedAt は doc に乗らず
  // index にしか無いため、引き継がないと作り直しで落ちてしまう（=一覧へ復活する）。
  it("差分更新（stale）でアーカイブ済みノートの archivedAt を保持する", async () => {
    const archivedEntry: NoteIndexEntry = {
      ...buildIndexEntry("file-1", mockDoc()),
      modifiedAt: "2026-03-31T00:00:00Z",
      fileModifiedAt: "2026-03-31T00:00:00Z", // ファイルより古い → stale
      archivedAt: "2026-04-01T00:00:00Z",
    };
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION,
      updatedAt: "2026-03-31T00:00:00Z",
      notes: [archivedEntry],
    };
    // mockFile の modifiedTime は 2026-03-31T12:00:00Z で entry の fileModifiedAt より新しい → stale 判定
    const docCache = new Map<string, GraphiumDocument>([["file-1", mockDoc()]]);

    const result = await ensureIndex([mockFile("file-1")], docCache, existing);
    const entry = result.notes.find((n) => n.noteId === "file-1");
    expect(entry?.archivedAt).toBe("2026-04-01T00:00:00Z");
  });

  it("差分更新（stale）でゴミ箱のノートの deletedAt を保持する", async () => {
    const trashedEntry: NoteIndexEntry = {
      ...buildIndexEntry("file-1", mockDoc()),
      modifiedAt: "2026-03-31T00:00:00Z",
      fileModifiedAt: "2026-03-31T00:00:00Z", // ファイルより古い → stale
      deletedAt: "2026-04-01T00:00:00Z",
    };
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION,
      updatedAt: "2026-03-31T00:00:00Z",
      notes: [trashedEntry],
    };
    const docCache = new Map<string, GraphiumDocument>([["file-1", mockDoc()]]);

    const result = await ensureIndex([mockFile("file-1")], docCache, existing);
    const entry = result.notes.find((n) => n.noteId === "file-1");
    expect(entry?.deletedAt).toBe("2026-04-01T00:00:00Z");
  });

  // schema bump 時の全件再構築でもフラグを失わないこと。
  it("全件再構築（version 不一致）でも archivedAt を保持する", async () => {
    const archivedEntry: NoteIndexEntry = {
      ...buildIndexEntry("file-1", mockDoc()),
      modifiedAt: "2026-03-31T00:00:00Z",
      archivedAt: "2026-04-01T00:00:00Z",
    };
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION - 1, // 古い → full rebuild
      updatedAt: "2026-03-31T00:00:00Z",
      notes: [archivedEntry],
    };
    const docCache = new Map<string, GraphiumDocument>([["file-1", mockDoc()]]);

    const result = await ensureIndex([mockFile("file-1")], docCache, existing);
    const entry = result.notes.find((n) => n.noteId === "file-1");
    expect(entry?.archivedAt).toBe("2026-04-01T00:00:00Z");
  });
});

describe("版が上がったときの Wiki の行", () => {
  it("引き継いだ古い形の Wiki の行は、次の組み直しで必ず読み直される", async () => {
    // 引き継いだ行は今の版の索引として保存される。読み直しが終わる前にアプリが終わっても、
    // 次の起動で「変わっていない」として使い回されないこと
    const wikiRow = {
      ...buildIndexEntry("wiki-1", mockDoc()),
      source: "ai",
      fileModifiedAt: "2026-03-31T00:00:00Z",
    } as NoteIndexEntry;
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION - 1,
      updatedAt: "2026-03-31T00:00:00Z",
      notes: [buildIndexEntry("file-1", mockDoc()), wikiRow],
    };
    const docCache = new Map<string, GraphiumDocument>([["file-1", mockDoc()]]);

    const rebuilt = await ensureIndex([mockFile("file-1")], docCache, existing);
    expect(rebuilt.version).toBe(INDEX_SCHEMA_VERSION);
    expect(rebuilt.notes.find((n) => n.noteId === "wiki-1")).toBeTruthy();

    const wikiFile: GraphiumFile = { ...mockFile("wiki-1"), modifiedTime: "2026-03-31T00:00:00Z" };
    const { reusable, toLoad } = partitionWikiFilesForIndex([wikiFile], rebuilt);
    expect(reusable.size).toBe(0);
    expect(toLoad.map((f) => f.id)).toEqual(["wiki-1"]);
  });
});

describe("ensureIndex の全件再構築の保存", () => {
  const writes: GraphiumIndex[] = [];
  const writingProvider = {
    id: "test-mem-rebuild-writes",
    writeAppData: async (_key: string, data: unknown) => {
      writes.push(structuredClone(data) as GraphiumIndex);
    },
    readAppData: async () => null,
    loadFile: async () => {
      throw new Error("loadFile should not be called when docCache is pre-populated");
    },
  } as unknown as StorageProvider;
  let previousProviderId: string;

  beforeEach(() => {
    writes.length = 0;
    previousProviderId = getActiveProvider().id;
    registerProvider(writingProvider);
    setActiveProvider("test-mem-rebuild-writes");
  });
  afterEach(() => {
    setActiveProvider(previousProviderId);
  });

  it("索引の版が古くても、フラグと Wiki の行を欠いた索引を保存しない", async () => {
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION - 1,
      updatedAt: "2026-03-31T00:00:00Z",
      notes: [
        { ...buildIndexEntry("file-1", mockDoc()), deletedAt: "2026-04-01T00:00:00Z" },
        { ...buildIndexEntry("wiki-1", mockDoc()), source: "ai", archivedAt: "2026-04-02T00:00:00Z" },
      ],
    };
    const docCache = new Map<string, GraphiumDocument>([["file-1", mockDoc()]]);

    await ensureIndex([mockFile("file-1")], docCache, existing);
    await vi.waitFor(() => expect(writes).toHaveLength(1));

    const saved = new Map(writes[0].notes.map((n) => [n.noteId, n]));
    expect(saved.get("file-1")?.deletedAt).toBe("2026-04-01T00:00:00Z");
    expect(saved.get("wiki-1")?.archivedAt).toBe("2026-04-02T00:00:00Z");
  });

  it("索引が無いときは再構築した索引を保存する", async () => {
    const docCache = new Map<string, GraphiumDocument>([["file-1", mockDoc()]]);
    await ensureIndex([mockFile("file-1")], docCache, null);
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].notes.map((n) => n.noteId)).toEqual(["file-1"]);
  });
});

// 更新日時の出どころ（v30）: 一覧の更新日時はノートの modifiedAt、古さの判定はファイルの更新時刻
describe("ensureIndex の更新日時（v30）", () => {
  const loaded: string[] = [];
  const mockProvider = {
    id: "test-mem-v30",
    writeAppData: async () => {},
    readAppData: async () => null,
    loadFile: async (id: string) => {
      loaded.push(id);
      return mockDoc({ title: `読み直し-${id}` });
    },
  } as unknown as StorageProvider;
  registerProvider(mockProvider);
  setActiveProvider("test-mem-v30");

  const freshEntry = (id: string, fileTime: string): NoteIndexEntry => ({
    ...buildIndexEntry(id, mockDoc(), { ...mockFile(id), modifiedTime: fileTime }),
  });

  it("全件再構築: modifiedAt は doc から・doc に無ければファイルの時刻・fileModifiedAt はファイルの時刻", async () => {
    const files = [mockFile("a"), mockFile("b")];
    const docCache = new Map<string, GraphiumDocument>([
      ["a", mockDoc()],
      ["b", mockDoc({ modifiedAt: "" })],
    ]);
    const result = await ensureIndex(files, docCache, null);
    const a = result.notes.find((n) => n.noteId === "a");
    const b = result.notes.find((n) => n.noteId === "b");
    expect(a?.modifiedAt).toBe("2026-03-31T00:00:00Z");
    expect(a?.fileModifiedAt).toBe("2026-03-31T12:00:00Z");
    expect(b?.modifiedAt).toBe("2026-03-31T12:00:00Z");
    expect(b?.fileModifiedAt).toBe("2026-03-31T12:00:00Z");
    expect(result.version).toBe(INDEX_SCHEMA_VERSION);
  });

  it("v29 の索引（fileModifiedAt なし）を読むと全件作り直しになり、今の版になる", async () => {
    const legacy = {
      ...buildIndexEntry("a", mockDoc()),
      modifiedAt: "2026-03-31T12:00:00Z", // v29 はファイルの時刻が入っていた
    } as NoteIndexEntry;
    delete (legacy as { fileModifiedAt?: string }).fileModifiedAt;
    const existing: GraphiumIndex = { version: 29, updatedAt: "2026-03-31T12:00:00Z", notes: [legacy] };
    const docCache = new Map<string, GraphiumDocument>([["a", mockDoc()]]);

    const result = await ensureIndex([mockFile("a")], docCache, existing);
    expect(result.version).toBe(INDEX_SCHEMA_VERSION);
    expect(INDEX_SCHEMA_VERSION).toBe(43);
    const a = result.notes.find((n) => n.noteId === "a");
    expect(a?.modifiedAt).toBe("2026-03-31T00:00:00Z");
    expect(a?.fileModifiedAt).toBe("2026-03-31T12:00:00Z");
  });

  it("差分更新: ファイルの時刻が fileModifiedAt より新しいノートだけ作り直し、modifiedAt は doc のまま", async () => {
    // 幅だけを書き換えたノート: ファイルの時刻は進むが doc.modifiedAt は同じ
    const rewrittenFile = { ...mockFile("rewritten"), modifiedTime: "2026-10-01T09:00:00Z" };
    const untouchedFile = mockFile("untouched");
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION,
      updatedAt: "2026-03-31T12:00:00Z",
      notes: [freshEntry("rewritten", "2026-03-31T12:00:00Z"), freshEntry("untouched", "2026-03-31T12:00:00Z")],
    };
    const docCache = new Map<string, GraphiumDocument>([
      ["rewritten", mockDoc({ title: "作り直し後" })],
      ["untouched", mockDoc({ title: "作り直されない" })],
    ]);

    const result = await ensureIndex([rewrittenFile, untouchedFile], docCache, existing);
    const rewritten = result.notes.find((n) => n.noteId === "rewritten");
    const untouched = result.notes.find((n) => n.noteId === "untouched");
    expect(rewritten?.title).toBe("作り直し後"); // 作り直された
    expect(rewritten?.modifiedAt).toBe("2026-03-31T00:00:00Z"); // doc のまま
    expect(rewritten?.fileModifiedAt).toBe("2026-10-01T09:00:00Z");
    expect(untouched?.title).toBe("テストノート"); // 作り直されない（古さの判定に引っかからない）
  });

  it("ファイルの時刻が fileModifiedAt と同じ（modifiedAt より新しくても）なら古いとみなさない", async () => {
    // doc.modifiedAt(03-31T00:00) よりファイルの時刻(12:00)が新しいのは通常の状態
    const existing: GraphiumIndex = {
      version: INDEX_SCHEMA_VERSION,
      updatedAt: "2026-03-31T12:00:00Z",
      notes: [freshEntry("a", "2026-03-31T12:00:00Z")],
    };
    const result = await ensureIndex([mockFile("a")], new Map(), existing);
    expect(result).toBe(existing); // 変更なし → 既存の索引をそのまま返す
    expect(loaded).toHaveLength(0);
  });

  it("fileModifiedAt の無いエントリ（引き継ぎ分）は modifiedAt と比べる", async () => {
    const legacy = freshEntry("a", "2026-03-31T12:00:00Z");
    delete (legacy as { fileModifiedAt?: string }).fileModifiedAt;
    const existing: GraphiumIndex = { version: INDEX_SCHEMA_VERSION, updatedAt: "x", notes: [legacy] };
    // modifiedAt(03-31T00:00) よりファイル(12:00)が新しい → 作り直し
    const docCache = new Map<string, GraphiumDocument>([["a", mockDoc({ title: "作り直し後" })]]);
    const result = await ensureIndex([mockFile("a")], docCache, existing);
    expect(result.notes.find((n) => n.noteId === "a")?.title).toBe("作り直し後");
  });
});

// ── step コンテナ（手順ブロック）の収集 ──
// 見出し + procedure に代わる新しい手順の書き方。headings は level:2|3 型なので
// step は入れられず、専用の steps フィールドに集める。
describe("step コンテナの収集", () => {
  const docWithSteps = (blocks: any[]): GraphiumDocument =>
    mockDoc({
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks,
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    } as Partial<GraphiumDocument>);

  const step = (id: string, title: string, children: any[] = []) => ({
    id,
    type: "step",
    content: [{ type: "text", text: title }],
    children,
  });

  it("step のタイトルを steps に集める", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWithSteps([step("s1", "前処理"), step("s2", "反応 A")]),
    );
    expect(entry.steps).toEqual([
      { blockId: "s1", text: "前処理" },
      { blockId: "s2", text: "反応 A" },
    ]);
  });

  it("step を含まないノートでは steps は undefined（既存インデックスと同じ形）", () => {
    const entry = buildIndexEntry("file-1", mockDoc());
    expect(entry.steps).toBeUndefined();
  });

  it("入れ子の step も文書順に集める", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWithSteps([step("outer", "外側", [step("inner", "内側")])]),
    );
    expect(entry.steps?.map((s) => s.blockId)).toEqual(["outer", "inner"]);
  });

  it("step の中に置いた見出しも headings に残る（outline から消えない）", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWithSteps([
        step("s1", "反応 A", [
          { id: "h-in", type: "heading", props: { level: 3 }, content: [{ type: "text", text: "条件" }] },
        ]),
      ]),
    );
    expect(entry.headings).toEqual([{ blockId: "h-in", text: "条件", level: 3 }]);
  });

  it("step は headings には入らない（型が違う）", () => {
    const entry = buildIndexEntry("file-1", docWithSteps([step("s1", "前処理")]));
    expect(entry.headings).toEqual([]);
  });
});

// ── inline の文字列化（v28）──
// 目次・プレビューは平文。リンクは中身の文字（"[object Object]" にしない）、数式は $…$、
// 上付き・下付きはタグを入れない。
describe("見出し・step・ラベルのプレビューの inline の文字列化", () => {
  const link = (text: string) => ({
    type: "link",
    href: "https://example.com",
    content: [{ type: "text", text, styles: {} }],
  });
  const docWith = (blocks: any[], labels: Record<string, string> = {}): GraphiumDocument =>
    mockDoc({
      pages: [{ id: "page-1", title: "Main", blocks, labels, provLinks: [], knowledgeLinks: [] }],
    } as Partial<GraphiumDocument>);

  it("見出しと step のタイトルは、リンクを中身の文字に、インライン数式を $…$ にする", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWith([
        { id: "h1", type: "heading", props: { level: 2 }, content: [link("参考資料"), { type: "text", text: " のまとめ" }] },
        { id: "h2", type: "heading", props: { level: 3 }, content: [{ type: "inlineMath", props: { latex: "\\alpha" } }, { type: "text", text: " 相の析出" }] },
        { id: "s1", type: "step", content: [{ type: "text", text: "手順は " }, link("メーカーの説明書")], children: [] },
      ]),
    );
    expect(entry.headings).toEqual([
      { blockId: "h1", text: "参考資料 のまとめ", level: 2 },
      { blockId: "h2", text: "$\\alpha$ 相の析出", level: 3 },
    ]);
    expect(entry.steps).toEqual([{ blockId: "s1", text: "手順は メーカーの説明書" }]);
  });

  it("ラベルのプレビューもリンクを中身の文字にする", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWith(
        [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "条件は " }, link("前回のノート")] }],
        { b1: "procedure" },
      ),
    );
    expect(entry.labels).toEqual([{ blockId: "b1", label: "procedure", preview: "条件は 前回のノート" }]);
  });

  it("extractBlockText は平文（上付き・下付きのタグを入れない）", () => {
    const block = {
      id: "b1",
      type: "paragraph",
      content: [
        { type: "text", text: "H", styles: {} },
        { type: "text", text: "2", styles: { subscript: true } },
        { type: "text", text: "O を ", styles: {} },
        { type: "inlineMath", props: { latex: "10^5" } },
        { type: "text", text: " Pa で", styles: {} },
      ],
    };
    expect(extractBlockText(block)).toBe("H2O を $10^5$ Pa で");
  });
});

describe("ラベル付きの表を行ごとに集める（v43）", () => {
  const cell = (text: string, id?: string) => ({
    type: "tableCell",
    content: text ? [{ type: "text", text, styles: id ? { tableRowIdentity: id } : {} }] : [],
    props: {},
  });
  const table = (id: string, rows: any[][]) => ({
    id,
    type: "table",
    content: { type: "tableContent", rows: rows.map((cells) => ({ cells })) },
    children: [],
  });
  const entryOf = (blocks: any[], labels: Record<string, string>) =>
    buildIndexEntry("n1", {
      version: 7,
      title: "t",
      pages: [{ id: "main", title: "t", blocks, labels, provLinks: [], knowledgeLinks: [] }],
      createdAt: "2026-12-23T00:00:00.000Z",
      modifiedAt: "2026-12-23T00:00:00.000Z",
    } as any);

  it("物の表は行の名前と項目、条件の表は値のあるセルが 1 件ずつになる（ステップの中も）", () => {
    const entry = entryOf(
      [
        {
          id: "s1",
          type: "step",
          content: [],
          children: [
            table("m", [[cell("名前"), cell("量")], [cell("BaCO₃", "row_a"), cell("12 g")], [cell("TiO₂", "row_b"), cell("")], [cell(""), cell("3 g")]]),
            table("c", [[cell("温度"), cell("時間")], [cell("900 ℃"), cell("")]]),
          ],
        },
      ],
      { m: "material", c: "attribute" },
    );
    expect(entry.inlineLabels?.map((l) => [l.blockId, l.label, l.text])).toEqual([
      ["m", "material", "BaCO₃"],
      ["m", "attribute", "量: 12 g"],
      ["m", "material", "TiO₂"],
      ["c", "attribute", "温度: 900 ℃"],
    ]);
    expect(entry.inlineLabels?.[0].entityId).toBe("row_a");
    // 種類での絞り込みは labels を見るので残し、名前の一覧では表をつないだ文字を出さない
    expect(entry.labels.map((l) => l.blockId)).toEqual(["m", "c"]);
    expect(blockLabelsForNames(entry)).toEqual([]);
  });

  it("行が多い表・行の形が崩れた表は行に分けず、ノートは索引に残る", () => {
    const big = table("big", [[cell("名前")], ...Array.from({ length: 201 }, (_, i) => [cell(`s${i}`)])]);
    const broken = { id: "br", type: "table", content: { type: "tableContent", rows: [{ cells: [cell("名前")] }, {}] }, children: [] };
    const entry = entryOf([big, broken], { big: "material", br: "material" });
    expect(entry.inlineLabels).toBeUndefined();
    expect(blockLabelsForNames(entry).map((l) => l.blockId)).toContain("big");
  });

  it("ラベルの無い表は集めず、名前の行がまだ無い表は今までどおり labels だけに出る", () => {
    const entry = entryOf([table("x", [[cell("名前")], [cell("A")]]), table("e", [[cell("名前")], [cell("")]])], { e: "tool" });
    expect(entry.inlineLabels).toBeUndefined();
    expect(blockLabelsForNames(entry).map((l) => l.blockId)).toEqual(["e"]);
  });
});

describe("チェックリスト項目の収集（v32）", () => {
  const item = (id: string, text: string, checked: boolean, children: any[] = [], extra: any[] = []) => ({
    id,
    type: "checkListItem",
    props: { checked },
    content: [{ type: "text", text, styles: {} }, ...extra],
    children,
  });
  const docWith = (blocks: any[]): GraphiumDocument =>
    mockDoc({
      pages: [{ id: "page-1", title: "Main", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    } as Partial<GraphiumDocument>);

  it("文書順に集め、チェック済みかを写す", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWith([
        { id: "p", type: "paragraph", content: [{ type: "text", text: "前書き", styles: {} }] },
        item("c1", "試薬を注文する", false),
        item("c2", "装置を予約する", true),
      ]),
    );
    expect(entry.checklist).toEqual([
      { blockId: "c1", text: "試薬を注文する", checked: false },
      { blockId: "c2", text: "装置を予約する", checked: true },
    ]);
  });

  it("step・カラム・入れ子の項目の中にあるものも拾う", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWith([
        { id: "s1", type: "step", content: [{ type: "text", text: "前処理", styles: {} }], children: [item("c1", "粉砕する", false)] },
        {
          id: "col",
          type: "columnList",
          children: [{ id: "col-1", type: "column", children: [item("c2", "乾燥する", false)] }],
        },
        item("c3", "親の項目", false, [item("c4", "子の項目", true)]),
      ]),
    );
    expect(entry.checklist?.map((c) => c.blockId)).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("本文中のリンク先を links に持つ（本文は中身の文字）", () => {
    const entry = buildIndexEntry(
      "file-1",
      docWith([
        item("c1", "進捗は ", false, [], [
          { type: "link", href: "https://tasks.example/123", content: [{ type: "text", text: "タスク #123", styles: {} }] },
          { type: "text", text: " を見る", styles: {} },
        ]),
      ]),
    );
    expect(entry.checklist).toEqual([
      { blockId: "c1", text: "進捗は タスク #123 を見る", checked: false, links: ["https://tasks.example/123"] },
    ]);
  });

  it("本文が空の項目は載せず、チェックリストの無いノートは undefined", () => {
    const withEmpty = buildIndexEntry("file-1", docWith([item("c1", "   ", false)]));
    expect(withEmpty.checklist).toBeUndefined();
    const none = buildIndexEntry("file-2", mockDoc());
    expect(none.checklist).toBeUndefined();
  });
});

describe("壊れたノートがあっても索引が止まらない（Wiki 側・保存時）", () => {
  const poisoned = () => {
    const doc = mockDoc({ title: "毒" });
    (doc.pages[0] as unknown as { provLinks: unknown }).provLinks = 5;
    return doc;
  };

  it("tryBuildIndexEntry は壊れたノートで null を返し、正常なノートは作る", () => {
    expect(tryBuildIndexEntry("bad", poisoned())).toBeNull();
    expect(tryBuildIndexEntry("ok", mockDoc({ title: "正常" }))?.title).toBe("正常");
  });

  it("updateIndexEntry は壊れたノートでは索引をそのまま返す", () => {
    const index = mockIndex([]);
    expect(updateIndexEntry(index, "bad", poisoned())).toBe(index);
  });
});

describe("hasRecordedTranscript（v35）", () => {
  const block = (props: object, children: object[] = []) => ({ id: "t", type: "meetingTranscript", props, children });

  it("fileId があれば true", () => {
    expect(hasRecordedTranscript([block({ fileId: "f1" })])).toBe(true);
  });

  it("recordingId だけでも true", () => {
    expect(hasRecordedTranscript([block({ recordingId: "r1" })])).toBe(true);
  });

  it("どちらも空（録音前のブロック）なら false", () => {
    expect(hasRecordedTranscript([block({ fileId: "", recordingId: "" })])).toBe(false);
  });

  it("子ブロックの中にあっても true", () => {
    expect(hasRecordedTranscript([{ id: "p", type: "paragraph", children: [block({ fileId: "f1" })] }])).toBe(true);
  });

  it("文字起こしブロックが無ければ false", () => {
    expect(hasRecordedTranscript([{ id: "p", type: "paragraph", content: [] }])).toBe(false);
    expect(hasRecordedTranscript([])).toBe(false);
  });
});

describe("人が書き換えた日（editedAt・v40）", () => {
  // 端末の時刻帯に関わらず同じ暦日になるよう、日中（12 時台 UTC）の時刻だけを使う
  const prov = (revs: [string, EditActivityType][]): DocumentProvenance => ({
    agents: [],
    activities: revs.map(([at, type], i) => ({ id: `edit_${i + 1}`, type, startedAt: at, endedAt: at, wasAssociatedWith: "a" })),
    revisions: revs.map(([at], i) => ({
      id: `rev_${i + 1}`,
      savedAt: at,
      summary: {} as DocumentProvenance["revisions"][number]["summary"],
      contentHash: `h${i}`,
      wasGeneratedBy: `edit_${i + 1}`,
    })),
  });

  it("人の操作の版を日ごとにまとめ、その日の最後の保存時刻を古い順に写す", () => {
    const entry = buildIndexEntry(
      "n",
      mockDoc({
        documentProvenance: prov([
          ["2026-11-12T12:40:00.000Z", "human_edit"],
          ["2026-11-10T12:00:00.000Z", "template_create"],
          ["2026-11-12T12:10:00.000Z", "human_edit"],
          ["2026-11-15T12:00:00.000Z", "ai_generation"],
          ["2026-11-16T12:00:00.000Z", "source_date_set"],
          ["2026-11-18T12:00:00.000Z", "snapshot_restore"],
        ]),
      }),
    );
    expect(entry.editedAt).toEqual(["2026-11-12T12:40:00.000Z", "2026-11-18T12:00:00.000Z"]);
  });

  it("版の記録が無い・人の版が無いノートと、ナレッジのページは持たない", () => {
    expect(buildIndexEntry("n", mockDoc()).editedAt).toBeUndefined();
    expect(
      buildIndexEntry("n", mockDoc({ documentProvenance: prov([["2026-11-15T12:00:00.000Z", "ai_generation"]]) }))
        .editedAt,
    ).toBeUndefined();
    expect(
      buildIndexEntry(
        "n",
        mockDoc({ source: "ai", documentProvenance: prov([["2026-11-15T12:00:00.000Z", "human_edit"]]) }),
      ).editedAt,
    ).toBeUndefined();
  });
});

describe("findIncomingReferencesMap", () => {
  it("1 件ずつ引いた findIncomingReferences と同じ結果になる（自己参照・ゴミ箱・重複リンクを含む）", () => {
    const link = (targetNoteId: string) => ({ targetNoteId }) as NoteIndexEntry["outgoingLinks"][number];
    const note = (noteId: string, targets: string[], extra: Partial<NoteIndexEntry> = {}): NoteIndexEntry => ({
      noteId, title: noteId, createdAt: "", modifiedAt: "", headings: [], labels: [],
      outgoingLinks: targets.map(link), ...extra,
    });
    const index: GraphiumIndex = {
      version: 1,
      updatedAt: "",
      notes: [
        note("a", ["b", "b", "a"]),
        note("b", ["a"], { deletedAt: "2026-01-01" }),
        note("c", ["a", "b"], { archivedAt: "2026-01-01" }),
      ],
    };
    const map = findIncomingReferencesMap(index, ["a", "b", "c"]);
    for (const id of ["a", "b", "c"]) {
      expect(map.get(id)).toEqual(findIncomingReferences(index, id));
    }
  });
});

describe("buildIndexEntry: ラベルの相手のブロックを引く", () => {
  const file = { id: "n", name: "n.graphium.json", modifiedTime: "2026-01-01", createdTime: "2026-01-01" };
  const docOf = (blocks: unknown[], labels: Record<string, string>) =>
    ({
      version: 5,
      title: "t",
      createdAt: "2026-01-01",
      modifiedAt: "2026-01-01",
      pages: [{ id: "p", title: "t", blocks, labels, provLinks: [], knowledgeLinks: [] }],
    }) as unknown as GraphiumDocument;
  const para = (id: string, text: string, children: unknown[] = []) => ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children,
  });

  it("同じ id が 2 つあるときは文書の順で先のもの（子は次の兄弟より先）", () => {
    const entry = buildIndexEntry("n", docOf([para("a", "親", [para("x", "子")]), para("x", "兄弟")], { x: "material" }), file);
    expect(entry.labels.map((l) => l.preview)).toEqual(["子"]);
  });

  it("null の混じった木でも投げずに読む", () => {
    const entry = buildIndexEntry("n", docOf([null, para("x", "本文")], { x: "material" }), file);
    expect(entry.labels.map((l) => l.preview)).toEqual(["本文"]);
  });

  it("ブロックもラベルも多いノートがすぐ読める", () => {
    const blocks = Array.from({ length: 50_000 }, (_, i) => ({ id: `k${i}`, type: "paragraph", props: {}, content: [] }));
    const labels = Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`g${i}`, "material"]));
    const doc = docOf(blocks, labels);
    const t = performance.now();
    const entry = buildIndexEntry("n", doc, file);
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(entry.labels).toEqual([]);
  });
});

// ブラウザの保存先は、以前スキルも通常ノートの一覧に含めていた。その頃の索引を持つ人が
// 更新しても、版を上げずに（全件を読み直さずに）スキルの行だけが外れること
describe("ensureIndex: 以前の一覧に混ざっていたスキルの行", () => {
  it("一覧に無いスキルの行だけを外し、ノートの印とナレッジの行は残す", async () => {
    const original = getActiveProvider();
    const writes: GraphiumIndex[] = [];
    registerProvider({
      id: "skill-row-test",
      getAuthState: () => ({ isSignedIn: true, userEmail: null }),
      async loadFile() {
        throw new Error("読み直しは要らない");
      },
      async readAppData() {
        return null;
      },
      async writeAppData(_key: string, data: unknown) {
        writes.push(data as GraphiumIndex);
      },
    } as unknown as StorageProvider);
    setActiveProvider("skill-row-test");
    try {
      const file = (id: string) => mockFile(id);
      const row = (id: string, extra: Partial<NoteIndexEntry> = {}): NoteIndexEntry => ({
        ...buildIndexEntry(id, mockDoc(), file(id)),
        ...extra,
      });
      const existing: GraphiumIndex = {
        version: INDEX_SCHEMA_VERSION,
        updatedAt: "2026-03-31T12:00:00Z",
        notes: [
          row("note"),
          row("archived", { archivedAt: "2026-04-01T00:00:00Z" }),
          row("trashed", { deletedAt: "2026-04-02T00:00:00Z" }),
          row("wiki-1", { source: "ai" }),
          row("__skill__knowledge-schema", { source: "skill" }),
          row("__skill__mine", { source: "skill" }),
        ],
      };
      const after = await ensureIndex([file("note"), file("archived"), file("trashed")], new Map(), existing);
      expect(after.notes.map((n) => n.noteId)).toEqual(["note", "archived", "trashed", "wiki-1"]);
      expect(after.notes.find((n) => n.noteId === "archived")?.archivedAt).toBe("2026-04-01T00:00:00Z");
      expect(after.notes.find((n) => n.noteId === "trashed")?.deletedAt).toBe("2026-04-02T00:00:00Z");
      // 外した形が保存され、次の起動はそのまま使われる
      await vi.waitFor(() => expect(writes).toHaveLength(1));
      expect(await ensureIndex([file("note"), file("archived"), file("trashed")], new Map(), after)).toBe(after);
    } finally {
      setActiveProvider(original.id);
    }
  });
});

describe("起動時に索引を読めなかったとき", () => {
  const row = (noteId: string, flags: Partial<NoteIndexEntry> = {}): NoteIndexEntry => ({
    ...buildIndexEntry(noteId, mockDoc()),
    ...flags,
  });
  const indexOf = (...notes: NoteIndexEntry[]): GraphiumIndex => ({
    version: INDEX_SCHEMA_VERSION,
    updatedAt: "2026-04-01T00:00:00Z",
    notes,
  });
  let strict: () => Promise<unknown>;
  const written: unknown[] = [];
  const useProvider = () => {
    registerProvider({
      id: "test-unreadable",
      readAppData: async () => null,
      readAppDataStrict: () => strict(),
      writeAppData: async (_key: string, data: unknown) => void written.push(data),
    } as unknown as StorageProvider);
    setActiveProvider("test-unreadable");
  };

  it("「無い」と「読めない」を分け、壊れた中身は作り直させる", async () => {
    useProvider();
    strict = async () => null;
    expect(await readIndexFileOrUnreadable([])).toEqual({ index: null, unreadable: false });
    strict = async () => {
      throw new Error("503");
    };
    expect(await readIndexFileOrUnreadable([0])).toEqual({ index: null, unreadable: true });
    strict = async () => JSON.parse("{");
    expect(await readIndexFileOrUnreadable([])).toEqual({ index: null, unreadable: false });
  });

  it("一瞬の失敗なら読み直して使う", async () => {
    useProvider();
    let calls = 0;
    strict = async () => {
      if (++calls === 1) throw new Error("503");
      return indexOf(row("n1", { deletedAt: "2026-04-01T00:00:00Z" }));
    };
    const { index, unreadable } = await readIndexFileOrUnreadable([0]);
    expect(unreadable).toBe(false);
    expect(index?.notes[0].deletedAt).toBe("2026-04-01T00:00:00Z");
  });

  it("読めるまでは索引を書かない", async () => {
    useProvider();
    setIndexWriteBlocked(true);
    await saveIndexFile(indexOf(row("n1")));
    expect(written).toHaveLength(0);
    setIndexWriteBlocked(false);
    await saveIndexFile(indexOf(row("n1")));
    expect(written).toHaveLength(1);
  });

  it("保存してあったゴミ箱・アーカイブの印を付け直す。読めない間に付けた印はそのまま", () => {
    const merged = withStoredFlags(
      indexOf(row("a"), row("b", { archivedAt: "2026-05-01T00:00:00Z" }), row("c")),
      indexOf(row("a", { deletedAt: "2026-04-01T00:00:00Z" }), row("b", { deletedAt: "2026-04-01T00:00:00Z" })),
    );
    expect(merged.notes.map((n) => [n.noteId, n.deletedAt, n.archivedAt])).toEqual([
      ["a", "2026-04-01T00:00:00Z", undefined],
      ["b", undefined, "2026-05-01T00:00:00Z"],
      ["c", undefined, undefined],
    ]);
  });
});
