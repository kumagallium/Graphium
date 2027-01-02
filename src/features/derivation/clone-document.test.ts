import { describe, it, expect } from "vitest";
import {
  cloneBlocksWithIdMap,
  remapLabels,
  remapByBlockId,
  remapLinks,
  buildDerivedDocument,
  appendDerivedNoteLink,
} from "./clone-document";
import type { BlockLink } from "../block-link/link-types";
import type { GraphiumDocument } from "../../lib/document-types";
import { migrateToLatest } from "../../lib/document-migration";
import { buildIndexEntry } from "../navigation/index-file";
import { compareNotes } from "../compare/compare-notes";

function makeLink(
  id: string,
  source: string,
  target: string,
  type: BlockLink["type"] = "informed_by",
): BlockLink {
  return {
    id,
    sourceBlockId: source,
    targetBlockId: target,
    type,
    layer: "prov",
    createdBy: "human",
  };
}

// ── cloneBlocksWithIdMap ──

describe("cloneBlocksWithIdMap", () => {
  it("flat な配列の各 block に新 ID を割り振り、idMap で旧→新 ID を返す", () => {
    const { blocks, idMap } = cloneBlocksWithIdMap([
      { id: "a", type: "paragraph" },
      { id: "b", type: "paragraph" },
    ]);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].id).not.toBe("a");
    expect(blocks[1].id).not.toBe("b");
    expect(blocks[0].id).not.toBe(blocks[1].id);
    expect(idMap.get("a")).toBe(blocks[0].id);
    expect(idMap.get("b")).toBe(blocks[1].id);
  });

  it("ネストされた children も再帰的に新 ID を割り振る", () => {
    const { blocks, idMap } = cloneBlocksWithIdMap([
      { id: "p", type: "p", children: [{ id: "c1", type: "p" }, { id: "c2", type: "p" }] },
    ]);
    expect(idMap.size).toBe(3);
    expect(blocks[0].children).toHaveLength(2);
    expect(blocks[0].children[0].id).not.toBe("c1");
    expect(idMap.get("c1")).toBe(blocks[0].children[0].id);
  });

  it("元の blocks 配列・children 配列を破壊しない", () => {
    const original = [{ id: "a", children: [{ id: "a1" }] }];
    const before = JSON.stringify(original);
    cloneBlocksWithIdMap(original);
    expect(JSON.stringify(original)).toBe(before);
  });

  it("type / props / content のフィールドはそのまま運ぶ", () => {
    const { blocks } = cloneBlocksWithIdMap([
      { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Hello" }] },
    ]);
    expect(blocks[0].type).toBe("heading");
    expect(blocks[0].props).toEqual({ level: 2 });
    expect(blocks[0].content).toEqual([{ type: "text", text: "Hello" }]);
  });
});

// ── remapLabels ──

describe("remapLabels", () => {
  it("idMap に含まれる旧キーだけ新キーで持ち直す", () => {
    const out = remapLabels(
      { a: "procedure", b: "material", outside: "tool" },
      new Map([["a", "A"], ["b", "B"]]),
    );
    expect(out).toEqual({ A: "procedure", B: "material" });
  });

  it("空 / undefined を安全に扱う", () => {
    expect(remapLabels(undefined, new Map())).toEqual({});
    expect(remapLabels({}, new Map())).toEqual({});
  });
});

// ── remapByBlockId ──

describe("remapByBlockId", () => {
  it("任意の値を block ID キーで張り直す", () => {
    const attrs = { a: { checked: true }, b: { checked: false } };
    const out = remapByBlockId(attrs, new Map([["a", "A"]]));
    expect(out).toEqual({ A: { checked: true } });
  });
});

// ── remapLinks ──

describe("remapLinks", () => {
  it("両端が idMap に含まれるリンクを新 ID で複製する", () => {
    const links = [makeLink("l1", "a", "b"), makeLink("l2", "a", "outside")];
    const out = remapLinks(links, new Map([["a", "A"], ["b", "B"]]));
    expect(out).toHaveLength(1);
    expect(out[0].sourceBlockId).toBe("A");
    expect(out[0].targetBlockId).toBe("B");
    expect(out[0].id).not.toBe("l1"); // link id も新規採番
  });

  it("片端が外なら捨てる", () => {
    const out = remapLinks([makeLink("l1", "a", "outside")], new Map([["a", "A"]]));
    expect(out).toHaveLength(0);
  });

  it("layer / type / createdBy はそのまま継承", () => {
    const link: BlockLink = {
      id: "l1",
      sourceBlockId: "a",
      targetBlockId: "b",
      type: "used",
      layer: "prov",
      createdBy: "ai",
      targetNoteId: "n1",
    };
    const out = remapLinks([link], new Map([["a", "A"], ["b", "B"]]));
    expect(out[0].type).toBe("used");
    expect(out[0].layer).toBe("prov");
    expect(out[0].createdBy).toBe("ai");
    expect(out[0].targetNoteId).toBe("n1");
  });
});

// ── buildDerivedDocument ──

function mockDoc(): GraphiumDocument {
  return {
    version: 3,
    title: "Original",
    pages: [
      {
        id: "main",
        title: "Original",
        blocks: [
          { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Step" }] },
          { id: "p", type: "paragraph", content: [{ type: "text", text: "Material A" }] },
        ],
        labels: { h: "procedure", p: "material" },
        provLinks: [makeLink("l1", "h", "p", "informed_by")],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("buildDerivedDocument", () => {
  it("ブロック / labels / provLinks をすべて新 ID で複製する", () => {
    const derived = buildDerivedDocument({
      sourceDoc: mockDoc(),
      sourceNoteId: "src-note",
      derivedTitle: "Derived",
      now: "2026-04-24T00:00:00.000Z",
    });

    const page = derived.pages[0];
    expect(derived.title).toBe("Derived");
    expect(derived.derivedFromNoteId).toBe("src-note");
    expect(derived.derivedFromBlockId).toBeUndefined();
    expect(page.blocks).toHaveLength(2);
    expect(page.blocks[0].id).not.toBe("h");
    expect(page.blocks[1].id).not.toBe("p");

    const newHId = page.blocks[0].id;
    const newPId = page.blocks[1].id;
    expect(page.labels).toEqual({ [newHId]: "procedure", [newPId]: "material" });
    expect(page.provLinks).toHaveLength(1);
    expect(page.provLinks[0].sourceBlockId).toBe(newHId);
    expect(page.provLinks[0].targetBlockId).toBe(newPId);
  });

  it("createdAt / modifiedAt / version を新規ノート扱いにする", () => {
    const derived = buildDerivedDocument({
      sourceDoc: mockDoc(),
      sourceNoteId: "src-note",
      derivedTitle: "Derived",
      now: "2026-04-24T00:00:00.000Z",
    });
    // 元（mockDoc）が version 3 なので、派生も 3 を引き継ぐ
    expect(derived.version).toBe(3);
    expect(derived.createdAt).toBe("2026-04-24T00:00:00.000Z");
    expect(derived.modifiedAt).toBe("2026-04-24T00:00:00.000Z");
  });

  it("本文の幅（A4・幅いっぱい）を元のノートから引き継ぐ", () => {
    const derive = (extra: object) =>
      buildDerivedDocument({
        sourceDoc: { ...mockDoc(), ...extra },
        sourceNoteId: "src-note",
        derivedTitle: "D",
      });
    expect(derive({ paperSize: "a4" }).paperSize).toBe("a4");
    expect(derive({ paperSize: "a4" }).fullWidth).toBeUndefined();
    expect(derive({ fullWidth: true }).fullWidth).toBe(true);
    expect(derive({ fullWidth: true }).paperSize).toBeUndefined();
    // 両方立った古いデータは A4 に正規化される
    const both = derive({ fullWidth: true, paperSize: "a4" });
    expect(both.paperSize).toBe("a4");
    expect(both.fullWidth).toBeUndefined();
    // 標準は何も書かない
    const std = derive({});
    expect(std.paperSize).toBeUndefined();
    expect(std.fullWidth).toBeUndefined();
  });

  it("元ドキュメントを破壊しない（pure）", () => {
    const src = mockDoc();
    const before = JSON.stringify(src);
    buildDerivedDocument({ sourceDoc: src, sourceNoteId: "src-note", derivedTitle: "X" });
    expect(JSON.stringify(src)).toBe(before);
  });

  it("複数ページのブロックとページ内メタデータをすべて複製する", () => {
    const src = mockDoc();
    src.pages[0].mediaInlineLabels = { p: { label: "material", entityId: "entity-p" } };
    src.pages[0].blockAlignments = { p: "center" };
    src.pages[0].mediaOcr = {
      p: { text: "OCR", confidence: 99, lang: "jpn", extractedAt: "2026-01-01T00:00:00.000Z" },
    };
    src.pages[0].memoQuotes = {
      p: { captureId: "cap_1", quotedAt: "2026-01-01T00:00:00.000Z", quotedText: "メモ" },
    };
    src.pages[0].highlights = [{
      id: "highlight-1",
      blockId: "p",
      from: 0,
      to: 3,
      label: "material",
      entityId: "entity-p",
      text: "Material A",
    }];
    src.pages[0].provLinks.push({
      ...makeLink("cross-page", "h", "p2"),
      targetPageId: "page-2",
    });
    src.pages.push({
      id: "page-2",
      title: "条件",
      derivedFromPageId: "main",
      derivedFromBlockId: "p",
      blocks: [{ id: "p2", type: "paragraph", content: [{ type: "text", text: "Second page" }] }],
      labels: { p2: "procedure" },
      provLinks: [],
      knowledgeLinks: [],
    });

    const derived = buildDerivedDocument({
      sourceDoc: src,
      sourceNoteId: "src-note",
      derivedTitle: "Derived",
    });

    expect(derived.pages).toHaveLength(2);
    expect(derived.pages[0].title).toBe("Derived");
    expect(derived.pages[1].title).toBe("条件");
    expect(derived.pages[1].id).not.toBe("page-2");
    expect(derived.pages[1].derivedFromPageId).toBe(derived.pages[0].id);
    expect(derived.pages[1].derivedFromBlockId).toBe(derived.pages[0].blocks[1].id);
    expect(derived.pages[1].blocks[0].id).not.toBe("p2");
    expect(derived.pages[1].labels).toEqual({
      [derived.pages[1].blocks[0].id]: "procedure",
    });
    const newPId = derived.pages[0].blocks[1].id;
    expect(derived.pages[0].mediaInlineLabels).toEqual({
      [newPId]: { label: "material", entityId: "entity-p" },
    });
    expect(derived.pages[0].blockAlignments).toEqual({ [newPId]: "center" });
    expect(derived.pages[0].mediaOcr).toEqual({
      [newPId]: { text: "OCR", confidence: 99, lang: "jpn", extractedAt: "2026-01-01T00:00:00.000Z" },
    });
    expect(derived.pages[0].memoQuotes).toEqual({
      [newPId]: { captureId: "cap_1", quotedAt: "2026-01-01T00:00:00.000Z", quotedText: "メモ" },
    });
    expect(derived.pages[0].highlights?.[0]).toMatchObject({
      blockId: newPId,
      text: "Material A",
    });
    expect(derived.pages[0].provLinks.find((link) => link.targetPageId)?.targetPageId)
      .toBe(derived.pages[1].id);
  });

  it("tableMeta を新しい block ID で張り直す", () => {
    const src = mockDoc();
    src.pages[0].blocks.push({
      id: "tbl",
      type: "table",
      content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "名前", styles: {} }]] }] },
    });
    src.pages[0].tableMeta = {
      tbl: { caption: "試料の一覧", columns: { 名前: ["note-link"] }, noteLinks: { "A-1": "note-x" } },
    };

    const page = buildDerivedDocument({
      sourceDoc: src,
      sourceNoteId: "src-note",
      derivedTitle: "Derived",
    }).pages[0];

    const newTableId = page.blocks[2].id;
    expect(newTableId).not.toBe("tbl");
    expect(page.tableMeta).toEqual({
      [newTableId]: {
        caption: "試料の一覧",
        columns: { 名前: ["note-link"] },
        noteLinks: { "A-1": "note-x" },
      },
    });
  });

  it("旧 indexTables / logTables を持つノートからの派生でも注釈を引き継ぐ", () => {
    const src = mockDoc();
    src.pages[0].blocks.push({
      id: "tbl",
      type: "table",
      content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "日時", styles: {} }]] }] },
    });
    src.pages[0].logTables = { tbl: { name: "頭痛ダイアリー" } };
    src.pages[0].indexTables = { tbl: { "2026-08-13 10:00": "note-y" } };

    const page = buildDerivedDocument({
      sourceDoc: src,
      sourceNoteId: "src-note",
      derivedTitle: "Derived",
    }).pages[0];

    const newTableId = page.blocks[2].id;
    expect(page.tableMeta).toEqual({
      [newTableId]: {
        caption: "頭痛ダイアリー",
        columns: { 日時: ["datetime-auto", "note-link"] },
        noteLinks: { "2026-08-13 10:00": "note-y" },
      },
    });
    // 派生ノートは新形式だけを持つ
    expect(page.logTables).toBeUndefined();
    expect(page.indexTables).toBeUndefined();
  });
});

// ── appendDerivedNoteLink ──

describe("appendDerivedNoteLink", () => {
  it("既存 noteLinks を保ったまま derived_from を追加する", () => {
    const out = appendDerivedNoteLink(
      [{ targetNoteId: "n1", sourceBlockId: "b1", type: "derived_from" }],
      "new-note",
    );
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual({ targetNoteId: "new-note", sourceBlockId: "", type: "derived_from" });
  });

  it("undefined / 空配列でも動く", () => {
    expect(appendDerivedNoteLink(undefined, "new")).toHaveLength(1);
    expect(appendDerivedNoteLink([], "new")).toHaveLength(1);
  });
});

// ── 派生した文書の version（中身の形と番号を合わせる） ──

/** 派生の結果から、ID の付け替えに依らない形を取り出す（ブロックの type / 文字 / 子と、ラベルの値の並び） */
function shapeOf(doc: GraphiumDocument) {
  const strip = (blocks: any[]): any[] =>
    blocks.map((b) => ({
      type: b.type,
      props: b.props,
      content: b.content,
      children: strip(b.children ?? []),
    }));
  // inline の書式の値（ent_<blockId>）はブロック ID 由来なので、付け替えの差として均す
  const norm = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/"ent_[^"]*"/g, '"ent_*"'));
  return doc.pages.map((p) => ({
    blocks: norm(strip(p.blocks)),
    labels: Object.values(p.labels ?? {}).sort(),
  }));
}

/** v6 の形のノート: step の中に表（attribute ラベル）、見出しに free.* ラベル */
function v6Doc(): GraphiumDocument {
  return {
    version: 6,
    title: "V6",
    pages: [
      {
        id: "main",
        title: "V6",
        blocks: [
          { id: "hd", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "メモ", styles: {} }], children: [] },
          {
            id: "st",
            type: "step",
            props: {},
            content: [{ type: "text", text: "混ぜる", styles: {} }],
            children: [
              {
                id: "tb",
                type: "table",
                props: {},
                content: {
                  type: "tableContent",
                  rows: [{ cells: [[{ type: "text", text: "温度", styles: {} }]] }],
                },
                children: [],
              },
            ],
          },
        ],
        labels: { tb: "attribute", hd: "free.メモ" },
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("buildDerivedDocument の version", () => {
  it("v6 の元から派生し、保存先から読み直しても、手順の表のラベルが消えない", () => {
    const derived = buildDerivedDocument({
      sourceDoc: v6Doc(),
      sourceNoteId: "src",
      derivedTitle: "D",
      now: "2026-04-24T00:00:00.000Z",
    });
    const reloaded = migrateToLatest(structuredClone(derived));
    const tableId = reloaded.pages[0].blocks[1].children![0].id;
    expect(reloaded.pages[0].labels[tableId]).toBe("attribute");
    expect(Object.values(reloaded.pages[0].labels)).toContain("free.メモ");
  });

  it("A: 元が 6 なら派生も 6。読み直してもラベル・ブロックが変わらない", () => {
    const derived = buildDerivedDocument({
      sourceDoc: v6Doc(),
      sourceNoteId: "src",
      derivedTitle: "D",
    });
    expect(derived.version).toBe(6);
    const reloaded = migrateToLatest(structuredClone(derived));
    expect(reloaded.pages[0].labels).toEqual(derived.pages[0].labels);
    expect(reloaded.pages[0].blocks).toEqual(derived.pages[0].blocks);
  });

  it("B: 元が古い形（version 3）なら派生も 3。読み直した形は、元を読み直した形と同じ", () => {
    const old = (): GraphiumDocument => ({
      version: 3,
      title: "Old",
      pages: [
        {
          id: "main",
          title: "Old",
          blocks: [
            { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "工程", styles: {} }], children: [] },
            { id: "m", type: "paragraph", props: {}, content: [{ type: "text", text: "試料A", styles: {} }], children: [] },
          ],
          labels: { h: "procedure", m: "material" },
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
      createdAt: "2026-01-01T00:00:00.000Z",
      modifiedAt: "2026-01-01T00:00:00.000Z",
    });
    const derived = buildDerivedDocument({ sourceDoc: old(), sourceNoteId: "src", derivedTitle: "Old" });
    expect(derived.version).toBe(3);
    const fromDerived = migrateToLatest(structuredClone(derived));
    const fromSource = migrateToLatest(old());
    expect(fromDerived.version).toBe(6);
    expect(shapeOf(fromDerived)).toEqual(shapeOf(fromSource));
    // 見出しが step になり、material は文字の書式に移っている
    expect(fromDerived.pages[0].blocks[0].type).toBe("step");
    expect(JSON.stringify(fromDerived.pages[0].blocks)).toContain("inlineMaterial");
  });

  it("元に version が無ければ 1", () => {
    const src: any = v6Doc();
    delete src.version;
    const derived = buildDerivedDocument({ sourceDoc: src, sourceNoteId: "src", derivedTitle: "D" });
    expect(derived.version).toBe(1);
  });

  it("元が今の最新より新しい番号なら、下げずにそのまま引き継ぐ", () => {
    const src: any = { ...v6Doc(), version: 99 };
    const derived: any = buildDerivedDocument({ sourceDoc: src, sourceNoteId: "src", derivedTitle: "D" });
    expect(derived.version).toBe(99);
  });
});

describe("buildDerivedDocument の計算とチャート", () => {
  it("写したノートの中の表と計算を指し、元のノートは変えない", () => {
    const targets = JSON.stringify({ ZT: { tableBlockId: "t", column: "ZT" } });
    const config = JSON.stringify({ series: [{ sourceBlockId: "c", yColumn: "ZT" }] });
    const sourceDoc = {
      version: 6,
      title: "src",
      pages: [{ id: "main", title: "", blocks: [
        { id: "t", type: "table", props: {} },
        { id: "c", type: "calc", props: { targets } },
        { id: "h", type: "chart", props: { config } },
      ] }],
    } as unknown as GraphiumDocument;
    const [t, c, h] = buildDerivedDocument({ sourceDoc, sourceNoteId: "n", derivedTitle: "copy" } as any).pages[0].blocks as any[];
    expect(JSON.parse(c.props.targets).ZT.tableBlockId).toBe(t.id);
    expect(JSON.parse(h.props.config).series[0].sourceBlockId).toBe(c.id);
    expect((sourceDoc.pages[0].blocks as any[])[1].props.targets).toBe(targets);
    expect((sourceDoc.pages[0].blocks as any[])[2].props.config).toBe(config);
  });
});

// ── 複製で落ちていた内容 ──

describe("buildDerivedDocument: @リンクとノートの欄を引き継ぐ", () => {
  function know(id: string, source: string, extra: Partial<BlockLink> = {}): BlockLink {
    return {
      id,
      sourceBlockId: source,
      targetBlockId: "",
      type: "reference",
      layer: "knowledge",
      createdBy: "human",
      ...extra,
    };
  }
  const derive = (sourceDoc: GraphiumDocument) =>
    buildDerivedDocument({ sourceDoc, sourceNoteId: "src-note", derivedTitle: "Copy" });

  it("@リンク（targetBlockId が空）と、ほかのノートのブロックを指すリンクを残す", () => {
    const src = mockDoc();
    src.pages[0].knowledgeLinks = [
      know("k1", "p", { targetNoteId: "note-2", sourceRowIdentity: "row_a" }),
      know("k2", "p", { targetNoteId: "data:file1" }),
      know("k3", "p", { targetNoteId: "note-3", targetBlockId: "far", targetPageId: "main" }),
      know("k4", "gone", { targetNoteId: "note-4" }),
      know("k5", "p", { targetBlockId: "gone" }),
    ];
    const page = derive(src).pages[0];
    const pId = page.blocks[1].id;
    expect(page.knowledgeLinks.map((l) => [l.sourceBlockId, l.targetNoteId, l.targetBlockId])).toEqual([
      [pId, "note-2", ""],
      [pId, "data:file1", ""],
      [pId, "note-3", "far"],
    ]);
    expect(page.knowledgeLinks[0].sourceRowIdentity).toBe("row_a");
    expect(page.knowledgeLinks[2].targetPageId).toBe("main");
    expect(page.knowledgeLinks.map((l) => l.id)).not.toContain("k1");
  });

  it("元のノート自身を指すリンクは、ブロックなら写しの中へ、ノート全体なら元のまま", () => {
    const src = mockDoc();
    src.pages[0].knowledgeLinks = [
      know("k1", "p", { targetNoteId: "src-note", targetBlockId: "h" }),
      know("k2", "p", { targetNoteId: "src-note" }),
    ];
    const page = derive(src).pages[0];
    expect(page.knowledgeLinks[0].targetBlockId).toBe(page.blocks[0].id);
    expect(page.knowledgeLinks[0].targetNoteId).toBeUndefined();
    expect(page.knowledgeLinks[1].targetNoteId).toBe("src-note");
  });

  const noteFields: Partial<GraphiumDocument> = {
    noteContexts: ["研究/熱電"],
    kind: "plan",
    sourceDate: "2025-03",
    sourceDateKind: "published",
    sourceUrl: "https://example.com/paper",
    sourceTitle: "Paper",
    sourceFetchedAt: "2026-01-01T00:00:00.000Z",
    sourceTextFileId: "text-1",
    sourcePdfFileId: "pdf-1",
    sourcePdfName: "paper.pdf",
    sourceDocumentFileId: "docx-1",
    sourceDocumentName: "memo.docx",
    citedAssetFileIds: ["f1"],
  };

  it("フォルダ・種類・資料の日付・出どころ・引用素材を引き継ぐ", () => {
    expect(derive({ ...mockDoc(), ...noteFields })).toMatchObject(noteFields);
  });

  it("元のノートだけの記録（共有の控え・取り込みの重複判定など）は持ち込まない", () => {
    const derived = derive({
      ...mockDoc(),
      sharedRef: { id: "s", type: "note", sharedAt: "x", hash: "h" },
      importSource: { path: "a.md", contentHash: "sha256:0", importedAt: "x" },
      partOfPlanNoteId: "plan-1",
    });
    expect(derived.sharedRef).toBeUndefined();
    expect(derived.importSource).toBeUndefined();
    expect(derived.partOfPlanNoteId).toBeUndefined();
  });

  it("索引が写しのフォルダと @リンクを読む", () => {
    const src = { ...mockDoc(), noteContexts: ["研究/熱電"] };
    src.pages[0].knowledgeLinks = [know("k1", "p", { targetNoteId: "note-2" })];
    const entry = buildIndexEntry("copy-note", derive(src));
    expect(entry.noteContexts).toEqual(["研究/熱電"]);
    expect(entry.outgoingLinks).toContainEqual(
      expect.objectContaining({ targetNoteId: "note-2", layer: "knowledge" }),
    );
  });
});

describe("ほかのノートから受け取った行を持つノートの複製", () => {
  const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
  const row = (id: string, name: string, styles: Record<string, unknown>, mass: string) => ({
    cells: [[t(name, { tableRowIdentity: id, ...styles })], [t(mass)]],
  });
  const source: any = {
    version: 7,
    title: "元",
    pages: [
      {
        id: "main",
        title: "元",
        blocks: [
          {
            id: "s1",
            type: "step",
            content: [t("焼成")],
            children: [
              {
                id: "tb",
                type: "table",
                content: {
                  type: "tableContent",
                  rows: [
                    { cells: [[t("名前")], [t("質量")]] },
                    row("row_in", "前駆体", { textColor: "blue" }, "2 g"),
                    row("row_broken", "消えた試料", { textColor: "red" }, "1 g"),
                    row("row_own", "助剤", { textColor: "green" }, "3 g"),
                  ],
                },
              },
            ],
          },
        ],
        labels: { tb: "material" },
        provLinks: ["row_in", "row_broken", "row_own"].map((id, i) => ({
          id: `l${i}`,
          sourceBlockId: "s1",
          targetBlockId: "other-step",
          targetNoteId: "other",
          sourceEntityId: id,
          type: "informed_by",
          createdBy: "human",
          layer: "prov",
        })),
        knowledgeLinks: [],
      },
    ],
    createdAt: "2027-01-01T00:00:00.000Z",
    modifiedAt: "2027-01-01T00:00:00.000Z",
  };

  it("線を落とした行の受け渡しの色だけを外す（自分で付けた色と元のノートは変えない）", () => {
    const before = JSON.stringify(source);
    const doc = buildDerivedDocument({ sourceDoc: source, sourceNoteId: "src", derivedTitle: "写し" });
    const rows = (doc.pages[0].blocks[0] as any).children[0].content.rows;
    expect(rows.map((r: any) => r.cells[0][0].styles.textColor)).toEqual([undefined, undefined, undefined, "green"]);
    expect(rows[1].cells[0][0].styles.tableRowIdentity).toBe("row_in");
    expect(JSON.stringify(source)).toBe(before);
  });

  it("並べて比べても、複製した直後は違いが出ない", () => {
    const doc = buildDerivedDocument({ sourceDoc: source, sourceNoteId: "src", derivedTitle: "写し" });
    const { different, same } = compareNotes([
      { noteId: "src", title: "元", page: source.pages[0] },
      { noteId: "copy", title: "写し", page: doc.pages[0] },
    ]);
    expect(different).toEqual([]);
    expect(same.length).toBeGreaterThan(0);
  });
});
