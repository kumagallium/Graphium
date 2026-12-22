import { describe, it, expect } from "vitest";
import { buildNoteGraph, limitGraphHops } from "./graph-builder";
import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import type { MediaIndex } from "../asset-browser/media-index";

function file(id: string): GraphiumFile {
  return { id, name: `${id}.graphium.json`, modifiedTime: "", createdTime: "" };
}

describe("buildNoteGraph — 外部ソースとエッジ畳み込み", () => {
  it("Word(.docx) 由来 document: ソースを外部ノードとして表示する", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "claim-1",
        {
          title: "知見",
          source: "ai",
          pages: [{ id: "p", title: "知見", blocks: [] }],
          wikiMeta: {
            kind: "claim",
            derivedFromNotes: ["document:doc-asset-1"],
            derivedFromChats: [],
          },
        } as unknown as GraphiumDocument,
      ],
    ]);
    const media: MediaIndex = {
      version: 2,
      updatedAt: "",
      media: [
        {
          fileId: "doc-asset-1",
          name: "20121128.docx",
          type: "document",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          url: "cdn://doc-asset-1",
          thumbnailUrl: "",
          uploadedAt: "",
          usedIn: [],
        },
      ],
    } as unknown as MediaIndex;

    const graph = buildNoteGraph("claim-1", [file("claim-1")], docs, media);
    const docNode = graph.nodes.find((n) => n.external === "document");
    expect(docNode).toBeDefined();
    expect(docNode!.title).toBe("20121128.docx");
    expect(graph.edges.some((e) => e.source === "document:doc-asset-1" && e.target === "claim-1")).toBe(true);
  });

  it("相互参照（A→B と B→A）を無向で 1 本に畳む", () => {
    // claim → atom（derivedFromClaims）と atom → claim（本文の knowledgeLinks 参照）の二重エッジ
    const docs = new Map<string, GraphiumDocument>([
      [
        "atom-1",
        {
          title: "洞察",
          source: "ai",
          pages: [
            {
              id: "p",
              title: "洞察",
              blocks: [],
              knowledgeLinks: [
                {
                  id: "kl",
                  sourceBlockId: "b",
                  targetBlockId: "",
                  targetNoteId: "claim-1",
                  type: "reference",
                  layer: "knowledge",
                  createdBy: "ai",
                },
              ],
            },
          ],
          wikiMeta: {
            kind: "atom",
            derivedFromNotes: [],
            derivedFromChats: [],
            derivedFromClaims: ["claim-1"],
          },
        } as unknown as GraphiumDocument,
      ],
      [
        "claim-1",
        {
          title: "知見",
          source: "ai",
          pages: [{ id: "p", title: "知見", blocks: [] }],
          wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [] },
        } as unknown as GraphiumDocument,
      ],
    ]);

    const graph = buildNoteGraph("atom-1", [file("atom-1"), file("claim-1")], docs, null);
    // atom-1 と claim-1 の間のエッジは 1 本だけ（無向で畳まれている）
    const between = graph.edges.filter(
      (e) =>
        (e.source === "atom-1" && e.target === "claim-1") ||
        (e.source === "claim-1" && e.target === "atom-1"),
    );
    expect(between.length).toBe(1);
  });

  it("自分自身を指す knowledgeLink で自己ループエッジを生成しない", () => {
    // 再生成でリネームされた知見が自分のタイトルを source 引用すると、
    // knowledgeLinks の targetNoteId が自分自身を指す自己参照リンクになる。
    const docs = new Map<string, GraphiumDocument>([
      [
        "claim-1",
        {
          title: "Al3V の 5% 合金化はフォノン散乱を増やして熱伝導率を下げる",
          source: "ai",
          pages: [
            {
              id: "p",
              title: "知見",
              blocks: [],
              knowledgeLinks: [
                {
                  id: "kl-self",
                  sourceBlockId: "b",
                  targetBlockId: "",
                  targetNoteId: "claim-1", // ← 自分自身を指す
                  type: "reference",
                  layer: "knowledge",
                  createdBy: "ai",
                },
              ],
            },
          ],
          wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [] },
        } as unknown as GraphiumDocument,
      ],
    ]);

    const graph = buildNoteGraph("claim-1", [file("claim-1")], docs, null);
    // 自己ループ（source === target）が 1 本も無いこと
    expect(graph.edges.some((e) => e.source === e.target)).toBe(false);
  });
});

describe("buildNoteGraph — 利用メディアの一貫表示（usedIn）", () => {
  const rawUrl = "https://news.example.com/article";
  function mediaIndexWith(
    type: "image" | "url" | "pdf" | "document" | "data" | "other",
    usedNoteId: string,
  ): MediaIndex {
    const fileId = type === "url" ? `url:${rawUrl}` : `${type}-1`;
    const nameByType: Record<string, string> = {
      url: "Example article",
      image: "fig.png",
      pdf: "paper.pdf",
      document: "report.docx",
      data: "ferment.csv",
      other: "recipe.zip",
    };
    return {
      version: 3,
      updatedAt: "",
      media: [
        {
          fileId,
          name: nameByType[type],
          type,
          mimeType: type === "url" ? "text/html" : "application/octet-stream",
          url: type === "url" ? rawUrl : `cdn://${fileId}`,
          thumbnailUrl: "",
          uploadedAt: "",
          usedIn: [{ noteId: usedNoteId, noteTitle: "Note", blockId: "b1" }],
        },
      ],
    } as unknown as MediaIndex;
  }

  it("本文にインラインリンクで使った URL ブックマークを url: ノードとして出す", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, mediaIndexWith("url", "note-1"));
    const urlNode = graph.nodes.find((n) => n.external === "url");
    expect(urlNode).toBeDefined();
    expect(urlNode!.id).toBe(`url:${rawUrl}`);
    expect(urlNode!.title).toBe("Example article"); // ブックマーク名で解決される
    expect(
      graph.edges.some(
        (e) =>
          (e.source === `url:${rawUrl}` && e.target === "note-1") ||
          (e.source === "note-1" && e.target === `url:${rawUrl}`),
      ),
    ).toBe(true);
  });

  it("現在ノートで使われていない URL は出さない", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    // 別ノートで使われている URL は note-1 のグラフには出ない
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, mediaIndexWith("url", "other-note"));
    expect(graph.nodes.some((n) => n.external === "url")).toBe(false);
  });

  it("画像は従来どおり media: ノードとして出る（回帰防止）", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, mediaIndexWith("image", "note-1"));
    const mediaNode = graph.nodes.find((n) => n.external === "media");
    expect(mediaNode).toBeDefined();
    expect(mediaNode!.mediaType).toBe("image");
  });

  // usedIn 経由（埋め込み file/pdf ブロック or @リンク引用）の document/pdf 素材も
  // 近接グラフに出す。以前は image/video/audio/url のみ描画し document/pdf を取りこぼしていた。
  it("usedIn の document 素材を document: ノードとして出す", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, mediaIndexWith("document", "note-1"));
    const docNode = graph.nodes.find((n) => n.external === "document");
    expect(docNode).toBeDefined();
    expect(docNode!.id).toBe("document:document-1");
    expect(docNode!.title).toBe("report.docx");
    expect(
      graph.edges.some(
        (e) =>
          (e.source === "document:document-1" && e.target === "note-1") ||
          (e.source === "note-1" && e.target === "document:document-1"),
      ),
    ).toBe(true);
  });

  it("usedIn のデータの表・その他の素材も media: ノードとして出す", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    for (const type of ["data", "other"] as const) {
      const graph = buildNoteGraph("note-1", [file("note-1")], docs, mediaIndexWith(type, "note-1"));
      const node = graph.nodes.find((n) => n.external === "media");
      expect(node).toBeDefined();
      expect(node!.id).toBe(`media:${type}-1`);
      expect(node!.mediaType).toBe(type);
      expect(node!.mediaFileId).toBe(`${type}-1`);
      expect(graph.edges.some((e) => e.source === node!.id && e.target === "note-1")).toBe(true);
    }
  });

  it("usedIn の PDF 素材を pdf: ノードとして出す", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, mediaIndexWith("pdf", "note-1"));
    const pdfNode = graph.nodes.find((n) => n.external === "pdf");
    expect(pdfNode).toBeDefined();
    expect(pdfNode!.id).toBe("pdf:pdf-1");
  });
});

describe("buildNoteGraph — relation の分離（内部キーがラベルに混入しない）", () => {
  const RELATION_KEYS = ["ingest", "atomize", "url", "media"];

  it("Wiki の derivedFromNotes（通常ノート）は relation=derived で sourceBlockLabel に関係キーが入らない", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "claim-1",
        {
          title: "知見",
          source: "ai",
          pages: [{ id: "p", title: "知見", blocks: [] }],
          wikiMeta: {
            kind: "claim",
            derivedFromNotes: ["note-1"],
            derivedFromChats: [],
          },
        } as unknown as GraphiumDocument,
      ],
      [
        "note-1",
        {
          title: "元ノート",
          source: "user",
          pages: [{ id: "p", title: "元ノート", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph(
      "claim-1",
      [file("claim-1"), file("note-1")],
      docs,
      null,
    );
    const edge = graph.edges.find(
      (e) => e.source === "note-1" && e.target === "claim-1",
    );
    expect(edge).toBeDefined();
    expect(edge!.relation).toBe("derived");
    expect(edge!.sourceBlockLabel).toBeUndefined();
    for (const e of graph.edges) {
      expect(RELATION_KEYS).not.toContain(e.sourceBlockLabel);
    }
  });

  it("知見の topicIds: トピックの周辺グラフに知見を参照の線で出す（旧形式の派生があれば派生が残る）", () => {
    const wiki = (kind: string, extra: Record<string, unknown> = {}) =>
      ({
        title: kind,
        source: "ai",
        pages: [{ id: "p", title: kind, blocks: [] }],
        wikiMeta: { kind, derivedFromNotes: [], derivedFromChats: [], ...extra },
      }) as unknown as GraphiumDocument;
    const docs = new Map<string, GraphiumDocument>([
      ["topic-1", wiki("topic", { derivedFromClaims: ["claim-legacy"] })],
      ["claim-1", wiki("claim", { topicIds: ["topic-1", "ghost"] })],
      ["claim-2", wiki("claim", { topicIds: ["topic-1"] })],
      ["claim-legacy", wiki("claim", { topicIds: ["topic-1"] })],
    ]);
    const graph = buildNoteGraph(
      "topic-1",
      ["topic-1", "claim-1", "claim-2", "claim-legacy"].map(file),
      docs,
      null,
    );
    const rel = (s: string) => graph.edges.filter((e) => e.source === s && e.target === "topic-1").map((e) => e.relation);
    expect(rel("claim-1")).toEqual(["reference"]);
    expect(rel("claim-2")).toEqual(["reference"]);
    expect(rel("claim-legacy")).toEqual(["derived"]);
    expect(graph.nodes.map((n) => n.id).sort()).toEqual(["claim-1", "claim-2", "claim-legacy", "topic-1"]);
  });

  it("Atom の derivedFromClaims（旧 'atomize'）は relation=derived でラベルに 'atomize' が入らない", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "atom-1",
        {
          title: "洞察",
          source: "ai",
          pages: [{ id: "p", title: "洞察", blocks: [] }],
          wikiMeta: {
            kind: "atom",
            derivedFromNotes: [],
            derivedFromChats: [],
            derivedFromClaims: ["claim-1"],
          },
        } as unknown as GraphiumDocument,
      ],
      [
        "claim-1",
        {
          title: "知見",
          source: "ai",
          pages: [{ id: "p", title: "知見", blocks: [] }],
          wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [] },
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph(
      "atom-1",
      [file("atom-1"), file("claim-1")],
      docs,
      null,
    );
    const edge = graph.edges.find(
      (e) => e.source === "claim-1" && e.target === "atom-1",
    );
    expect(edge).toBeDefined();
    expect(edge!.relation).toBe("derived");
    expect(edge!.sourceBlockLabel).toBeUndefined();
  });

  it("外部ソース（url:/pdf:）は relation=used でラベルに 'url' が入らない", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
          sourceUrl: "https://example.com/a",
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, null);
    const edge = graph.edges.find(
      (e) => e.source === "url:https://example.com/a" && e.target === "note-1",
    );
    expect(edge).toBeDefined();
    expect(edge!.relation).toBe("used");
    expect(edge!.sourceBlockLabel).toBeUndefined();
  });

  it("使用メディア（media:/pdf:/document:）は relation=used でラベルに 'media' が入らない", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "note-1",
        {
          title: "Note",
          source: "user",
          pages: [{ id: "p", title: "Note", blocks: [] }],
        } as unknown as GraphiumDocument,
      ],
    ]);
    const media: MediaIndex = {
      version: 2,
      updatedAt: "",
      media: [
        {
          fileId: "img-1",
          name: "fig.png",
          type: "image",
          mimeType: "image/png",
          url: "cdn://img-1",
          thumbnailUrl: "",
          uploadedAt: "",
          usedIn: [{ noteId: "note-1", noteTitle: "Note", blockId: "b1" }],
        },
      ],
    } as unknown as MediaIndex;
    const graph = buildNoteGraph("note-1", [file("note-1")], docs, media);
    const edge = graph.edges.find(
      (e) => e.source === "media:img-1" && e.target === "note-1",
    );
    expect(edge).toBeDefined();
    expect(edge!.relation).toBe("used");
    expect(edge!.sourceBlockLabel).toBeUndefined();
  });

  it("knowledgeLinks 由来は relation=reference", () => {
    const docs = new Map<string, GraphiumDocument>([
      [
        "atom-1",
        {
          title: "洞察",
          source: "ai",
          pages: [
            {
              id: "p",
              title: "洞察",
              blocks: [],
              knowledgeLinks: [
                {
                  id: "kl",
                  sourceBlockId: "b",
                  targetBlockId: "",
                  targetNoteId: "claim-1",
                  type: "reference",
                  layer: "knowledge",
                  createdBy: "ai",
                },
              ],
            },
          ],
          wikiMeta: { kind: "atom", derivedFromNotes: [], derivedFromChats: [] },
        } as unknown as GraphiumDocument,
      ],
      [
        "claim-1",
        {
          title: "知見",
          source: "ai",
          pages: [{ id: "p", title: "知見", blocks: [] }],
          wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [] },
        } as unknown as GraphiumDocument,
      ],
    ]);
    const graph = buildNoteGraph(
      "atom-1",
      [file("atom-1"), file("claim-1")],
      docs,
      null,
    );
    const edge = graph.edges.find(
      (e) => e.source === "atom-1" && e.target === "claim-1",
    );
    expect(edge).toBeDefined();
    expect(edge!.relation).toBe("reference");
  });
});

describe("limitGraphHops — 表示ホップ数で絞る", () => {
  const graph = {
    nodes: [
      { id: "a", title: "a", isCurrent: true, hop: 0 },
      { id: "b", title: "b", isCurrent: false, hop: 1 },
      { id: "c", title: "c", isCurrent: false, hop: 2 },
    ],
    edges: [
      { source: "b", target: "a" },
      { source: "c", target: "b" },
    ],
  };

  it("1 ホップなら 2 ホップのノードとその辺を落とす", () => {
    const g = limitGraphHops(graph, 1);
    expect(g.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(g.edges).toEqual([{ source: "b", target: "a" }]);
  });

  it("2 ホップなら元のデータをそのまま返す", () => {
    expect(limitGraphHops(graph, 2)).toBe(graph);
  });
});

// noteLinks の線は、相手の derivedFromNoteId が自分のときだけ派生。本文の @ でつないだだけの
// 線は向きの無いつながりなので「参照」で描く（2 ホップのグラフでは破線・矢印なし）
describe("buildNoteGraph — 本文の @ のつながり", () => {
  const n = (title: string, extra: Partial<GraphiumDocument> = {}) =>
    ({ title, pages: [{ id: "p", title, blocks: [] }], ...extra }) as unknown as GraphiumDocument;
  const link = (targetNoteId: string) => ({ targetNoteId, sourceBlockId: "b1", type: "derived_from" as const });

  it("@ で引いたノートは reference、派生で作ったノートは derived", () => {
    const docs = new Map<string, GraphiumDocument>([
      ["late", n("10/19 の回", { noteLinks: [link("early"), link("kid")] })],
      ["early", n("9/24 の回")],
      ["kid", n("試作 6", { derivedFromNoteId: "late" })],
    ]);
    const g = buildNoteGraph("late", [file("late"), file("early"), file("kid")], docs);
    const rel = (a: string, b: string) =>
      g.edges.find((e) => (e.source === a && e.target === b) || (e.source === b && e.target === a))?.relation;
    expect(rel("late", "early")).toBe("reference");
    expect(rel("late", "kid")).toBe("derived");
    expect(g.edges).toHaveLength(2);
  });

  it("子の本体が読めず親の noteLinks が参照に見えても、子の derivedFromNoteId の派生を残す", () => {
    // 読み込み順で先に親の線（参照）が来ても、畳むときは強い関係（派生）が勝つ
    const docs = new Map<string, GraphiumDocument>([
      ["parent", n("親", { noteLinks: [link("child")] })],
      ["child", n("子", { derivedFromNoteId: "parent" })],
    ]);
    const g = buildNoteGraph("parent", [file("parent"), file("child")], docs);
    expect(g.edges).toEqual([expect.objectContaining({ source: "parent", target: "child", relation: "derived" })]);
  });
});

describe("buildNoteGraph — 使わない設定の種別（hiddenKinds）", () => {
  const page = (kind?: string, from: string[] = []) =>
    ({
      title: kind ?? "ノート",
      source: kind ? "ai" : "human",
      pages: [{ id: "p", title: "", blocks: [] }],
      ...(kind ? { wikiMeta: { kind, derivedFromNotes: from, derivedFromChats: [] } } : {}),
    }) as unknown as GraphiumDocument;
  const docs = new Map([
    ["note", page()],
    ["claim-1", page("claim", ["note"])],
    ["topic-1", page("topic", ["note"])],
  ]);
  const files = [...docs.keys()].map(file);
  const hidden = new Set(["claim", "atom"]);

  it("ノートから見ると知見だけが消える", () => {
    expect(buildNoteGraph("note", files, docs, null, hidden).nodes.map((n) => n.id).sort()).toEqual(["note", "topic-1"]);
    expect(buildNoteGraph("note", files, docs, null).nodes).toHaveLength(3);
  });

  it("知見を直接開いたときは、その知見と元のノートを出す", () => {
    const ids = buildNoteGraph("claim-1", files, docs, null, hidden).nodes.map((n) => n.id);
    expect(ids).toContain("claim-1");
    expect(ids).toContain("note");
  });
});
