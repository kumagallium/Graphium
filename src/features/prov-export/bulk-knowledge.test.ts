// まとめての書き出しのナレッジのページ（bulk-knowledge.ts と buildProvZipFiles の knowledge）のテスト

import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { selectKnowledgeIds } from "../export-bundle/download";
import { buildProvZipFiles, PROV_ZIP_INDEX } from "./bulk-export";
import type { MaterialReader } from "./bulk-materials";

type Node = Record<string, unknown>;

function note(title: string, extra: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [{ id: "p", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    ...extra,
  } as unknown as GraphiumDocument;
}

function wiki(title: string, meta: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 6,
    title,
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-02T00:00:00.000Z",
    pages: [{ id: "p", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    wikiMeta: {
      kind: "claim",
      derivedFromNotes: [],
      derivedFromChats: [],
      generatedAt: "2026-12-01T01:00:00.000Z",
      generatedBy: { model: "m-1", version: "1" },
      ...meta,
    },
  } as unknown as GraphiumDocument;
}

const media = (fileId: string, extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
  fileId, name: `${fileId}.pdf`, type: "pdf", mimeType: "application/pdf", url: `file-media://${fileId}`,
  thumbnailUrl: "", uploadedAt: "2026-12-01T00:00:00.000Z", usedIn: [], ...extra,
});

const noteDocs: Record<string, GraphiumDocument> = { n1: note("ノート 1"), n2: note("ノート 2") };
const loadNote = async (id: string) => {
  const d = noteDocs[id];
  if (!d) throw new Error("missing");
  return d;
};
const knowledgeOf = (docs: Record<string, GraphiumDocument>) => ({
  ids: Object.keys(docs),
  load: async (id: string) => {
    const d = docs[id];
    if (!d) throw new Error("unreadable");
    return d;
  },
});
const markdown = async (_doc: GraphiumDocument, title: string) => `# ${title}\n`;
const graphOf = (files: Map<string, string>) => (JSON.parse(files.get(PROV_ZIP_INDEX)!)["@graph"] as Node[]);
const byId = (g: Node[], id: string) => g.find((n) => n["@id"] === id);

describe("buildProvZipFiles with knowledge", () => {
  it("(a) ナレッジを渡さないと knowledge/ も knowledgePages も出ない", async () => {
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null }, new Date(), { markdown });
    expect([...out.files.keys()].some((p) => p.startsWith("knowledge/"))).toBe(false);
    expect(out.knowledge).toBe(0);
    expect(out.files.get(PROV_ZIP_INDEX)).not.toContain("knowledge");
  });

  it("(b) ページの @id は graphium:note/<id>。ノートからの線の相手と一致する", async () => {
    const withLink = note("リンクつき");
    (withLink.pages[0] as unknown as { knowledgeLinks: unknown[] }).knowledgeLinks = [
      { id: "l", sourceBlockId: "b", targetBlockId: "x", targetNoteId: "w1", type: "references" },
    ];
    const docs: Record<string, GraphiumDocument> = { ...noteDocs, n3: withLink };
    const out = await buildProvZipFiles(["n3"], async (id) => docs[id], { noteIndex: null }, new Date(), {
      knowledge: knowledgeOf({ w1: wiki("知見") }),
    });
    const g = graphOf(out.files);
    const node = byId(g, "graphium:note/n3")!;
    const refs = (node["dcterms:references"] as Node[] | undefined)?.map((r) => r["@id"]) ?? [];
    const page = byId(g, "graphium:note/w1")!;
    expect(page).toBeTruthy();
    expect(refs).toContain(page["@id"]);
    expect(page["@type"]).toBe("Entity");
    expect(page["graphium:noteId"]).toBe("w1");
    expect(page["graphium:wikiKind"]).toBe("claim");
    expect(page["graphium:generatedBy"]).toBe("m-1");
    expect(page["dcterms:created"]).toBe("2026-12-01T00:00:00.000Z");
    expect(out.knowledge).toBe(1);
    // 束のメンバーはノートだけ。ナレッジは別の欄
    const exportNode = g[0];
    expect((exportNode["prov:hadMember"] as Node[]).map((m) => m["@id"])).toEqual(["graphium:note/n3"]);
    expect(exportNode["graphium:knowledgePages"]).toEqual([{ "@id": "graphium:note/w1" }]);
  });

  it("(c) 派生元の @id は prefix ごとに解決し、重複を除く", async () => {
    const w = wiki("知見", {
      derivedFromNotes: ["pdf:x", "n1", "n1"],
      citedKnowledgeIds: ["n1", "w2"],
      derivedFromClaims: ["pdf:x"],
      derivedFromChats: ["chat:123"],
    });
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null }, new Date(), {
      knowledge: knowledgeOf({ w1: w }),
    });
    const page = byId(graphOf(out.files), "graphium:note/w1")!;
    const ids = (page["prov:wasDerivedFrom"] as Node[]).map((r) => r["@id"]);
    expect(ids).toEqual(["graphium:pdf/x", "graphium:note/n1", "graphium:note/w2", "graphium:chat/123"]);
  });

  it("(c2) 派生元が無ければ prov:wasDerivedFrom を出さない", async () => {
    const out = await buildProvZipFiles([], loadNote, { noteIndex: null }, new Date(), {
      knowledge: knowledgeOf({ w1: wiki("知見") }),
    });
    expect(byId(graphOf(out.files), "graphium:note/w1")!["prov:wasDerivedFrom"]).toBeUndefined();
  });

  it("(d) 同じ題のページが 2 つあっても、Entity は 2 つ・Markdown のファイル名は別", async () => {
    const out = await buildProvZipFiles([], loadNote, { noteIndex: null }, new Date(), {
      markdown,
      knowledge: knowledgeOf({ w1: wiki("同じ題"), w2: wiki("同じ題") }),
    });
    const g = graphOf(out.files);
    const files = [byId(g, "graphium:note/w1")!["graphium:markdownFile"], byId(g, "graphium:note/w2")!["graphium:markdownFile"]];
    expect(new Set(files).size).toBe(2);
    for (const f of files) expect(out.files.has(f as string)).toBe(true);
    expect(out.knowledge).toBe(2);
  });

  it("(e) 孤立サロゲートを含む派生元 id は載らず、全体は止まらない", async () => {
    const bad = "n\uD800x";
    const out = await buildProvZipFiles([], loadNote, { noteIndex: null }, new Date(), {
      knowledge: knowledgeOf({ w1: wiki("知見", { derivedFromNotes: [bad, "n1"] }) }),
    });
    const page = byId(graphOf(out.files), "graphium:note/w1")!;
    expect((page["prov:wasDerivedFrom"] as Node[]).map((r) => r["@id"])).toEqual(["graphium:note/n1"]);
  });

  it("(f) Markdown を外すと knowledge/*.md と graphium:markdownFile が無く、Entity はある", async () => {
    const out = await buildProvZipFiles([], loadNote, { noteIndex: null }, new Date(), {
      knowledge: knowledgeOf({ w1: wiki("知見") }),
    });
    expect([...out.files.keys()].some((p) => p.startsWith("knowledge/"))).toBe(false);
    const page = byId(graphOf(out.files), "graphium:note/w1")!;
    expect(page).toBeTruthy();
    expect(page["graphium:markdownFile"]).toBeUndefined();
  });

  it("(f2) Markdown だけ選ぶと knowledge/<題>.md ができ、来歴を外していても索引に行が出る", async () => {
    const out = await buildProvZipFiles([], loadNote, { noteIndex: null }, new Date(), {
      prov: false,
      markdown,
      knowledge: knowledgeOf({ w1: wiki("知見") }),
    });
    expect(out.files.get("knowledge/知見.md")).toBe("# 知見\n");
    expect(byId(graphOf(out.files), "graphium:note/w1")!["graphium:markdownFile"]).toBe("knowledge/知見.md");
  });

  it("(g) ナレッジだけが使う素材が materials/ に入り、usedInNote にナレッジの @id が入る", async () => {
    const mediaIndex = [media("p1"), media("p2")];
    const reader: MaterialReader = { readBytes: async (e) => new TextEncoder().encode(`bytes ${e.fileId}`) };
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null, mediaIndex }, new Date(), {
      materials: reader,
      knowledge: knowledgeOf({ w1: wiki("知見", { derivedFromNotes: ["pdf:p1", "n1"] }) }),
    });
    expect([...out.binaries.keys()]).toEqual(["materials/p1.pdf"]);
    const row = byId(graphOf(out.files), "graphium:pdf/p1")!;
    expect((row["graphium:usedInNote"] as Node[]).map((r) => r["@id"])).toEqual(["graphium:note/w1"]);
  });

  it("(g2) ゴミ箱の素材は、ナレッジの派生元としてだけでは入れない", async () => {
    const mediaIndex = [media("p1", { deletedAt: "2026-12-02", archivedAt: "2026-12-02" }), media("p2", { archivedAt: "2026-12-02" })];
    const reader: MaterialReader = { readBytes: async (e) => new TextEncoder().encode(`bytes ${e.fileId}`) };
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null, mediaIndex }, new Date(), {
      materials: reader,
      knowledge: knowledgeOf({ w1: wiki("知見", { derivedFromNotes: ["pdf:p1", "pdf:p2"] }) }),
    });
    expect([...out.binaries.keys()]).toEqual(["materials/p2.pdf"]);
  });

  it("(i) 派生元の prefix と素材の種類が違っても、素材の行と同じ @id で指す", async () => {
    // 取り込み経路の名前（document:）と、素材の索引の種類（pdf）が一致しない実データの形
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null, mediaIndex: [media("f1")] }, new Date(), {
      markdown,
      knowledge: knowledgeOf({ w1: wiki("知見", { derivedFromNotes: ["document:f1"] }) }),
    });
    const g = graphOf(out.files);
    expect(byId(g, "graphium:note/w1")!["prov:wasDerivedFrom"]).toEqual([{ "@id": "graphium:pdf/f1" }]);
    expect(byId(g, "graphium:pdf/f1")).toBeTruthy();
  });

  it("(j) 素材のファイルを選ばなくても、ナレッジが元にした素材は名前と種類だけ載る", async () => {
    const mediaIndex = [media("f1"), media("u1", { type: "url", url: "https://example.com/a", name: "A" }), media("unused")];
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null, mediaIndex }, new Date(), {
      markdown,
      knowledge: knowledgeOf({ w1: wiki("知見", { derivedFromNotes: ["pdf:f1", "url:https://example.com/a"] }) }),
    });
    const g = graphOf(out.files);
    const row = byId(g, "graphium:pdf/f1")!;
    expect(row["graphium:notIncluded"]).toBe("not-selected");
    expect(row["graphium:file"]).toBeUndefined();
    expect(row["graphium:usedInNote"]).toEqual([{ "@id": "graphium:note/w1" }]);
    // Web のブックマークは URL で引け、素材の行と同じ @id になる
    const url = byId(g, "graphium:url/https%3A%2F%2Fexample.com%2Fa")!;
    expect(url["graphium:notIncluded"]).toBe("url");
    expect(byId(g, "graphium:note/w1")!["prov:wasDerivedFrom"]).toEqual([
      { "@id": "graphium:pdf/f1" },
      { "@id": "graphium:url/https%3A%2F%2Fexample.com%2Fa" },
    ]);
    // 使われていない素材は載らない。実体も入らない
    expect(byId(g, "graphium:pdf/unused")).toBeUndefined();
    expect(out.materials).toBe(0);
    expect([...out.files.keys()].some((k) => k.startsWith("materials/"))).toBe(false);
  });

  it("(h) 読めないページは failed に数え、graphium:failed に残る", async () => {
    const docs = { w1: wiki("知見") } as Record<string, GraphiumDocument>;
    const out = await buildProvZipFiles([], loadNote, { noteIndex: null }, new Date(), {
      knowledge: { ids: ["w1", "w2"], load: async (id) => { if (!docs[id]) throw new Error("x"); return docs[id]; } },
    });
    expect(out.knowledge).toBe(1);
    expect(out.failed).toBe(1);
    expect(graphOf(out.files)[0]["graphium:failed"]).toEqual([{ "graphium:noteId": "w2", "graphium:failedFile": "knowledge" }]);
  });

  it("来歴も Markdown も外れていれば、ナレッジも出さない", async () => {
    const out = await buildProvZipFiles(["n1"], loadNote, { noteIndex: null }, new Date(), {
      prov: false,
      knowledge: knowledgeOf({ w1: wiki("知見") }),
    });
    expect(out.knowledge).toBe(0);
  });
});

describe("selectKnowledgeIds", () => {
  const pages = [
    { id: "w1", derivedFromNotes: ["n1"] },
    { id: "w2", derivedFromNotes: ["n2", "n3"] },
    { id: "w3" },
  ];
  it("全ノートなら全ページ", () => {
    expect(selectKnowledgeIds("all", pages)).toEqual(["w1", "w2", "w3"]);
  });
  it("選んだノートを 1 つでも派生元に含むページだけ", () => {
    expect(selectKnowledgeIds(["n3", "n9"], pages)).toEqual(["w2"]);
    expect(selectKnowledgeIds([], pages)).toEqual([]);
  });
});
