// 「参照しない」のノートを共有した写しは、横断検索の結果・題の解決に出さない
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  entries: [] as unknown[],
  hits: [] as { kind: string; sourceId: string; chunkId: string; title: string; text: string; score: number }[],
}));
vi.mock("../sharing/shared-library-store", () => ({ getSharedLibrarySnapshot: () => ({ root: "/tmp/shared", entries: h.entries }) }));
vi.mock("../../lib/storage/shared/config", () => ({ getSharedAiEnabled: () => true }));
vi.mock("../embedding/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../embedding/client")>()),
  embedTexts: async () => ({ ok: true, vectors: [[1]], modelVersion: "v" }),
}));
vi.mock("../../lib/embedding-store", () => ({
  embeddingStore: {
    searchByVector: async () => [{ documentId: "s-k", sectionId: "a", score: 1, text: "写しのナレッジの節" }],
    getAllRecords: async () => [],
  },
}));
vi.mock("../lexical-search", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lexical-search")>()),
  lexicalSearch: {
    search: (_q: string, o: { kinds: string[]; excludeSourceIds?: Set<string> }) =>
      h.hits.filter((x) => o.kinds.includes(x.kind) && !o.excludeSourceIds?.has(x.sourceId)),
    listChunks: () => [{ chunkId: "c", heading: "写しの見出し", text: "写しの断片" }],
  },
}));

import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";
import { readSourceForTool, retrieveWikiContext, searchKnowledgeForTool } from "./retriever";

const entry = (id: string, type: string, title: string) => ({ id, type, hash: "h", extra: { title } });

beforeEach(() => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network");
  });
  h.entries = [entry("s-n", "note", "外したノートの写し"), entry("s-k", "knowledge", "外したナレッジの写し"), entry("s-other", "note", "他の人のノート")];
  h.hits = ["s-n", "s-other"].map((id) => ({ kind: "shared", sourceId: id, chunkId: "c", title: id === "s-n" ? "外したノートの写し" : "他の人のノート", text: `断片 ${id}`, score: 1 }));
  __resetAiGateForTest();
  setAiGateIndexes({ notes: [{ noteId: "n", sharedEntryId: "s-n" }, { noteId: "k", sharedEntryId: "s-k" }], media: [], memos: [] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("横断検索の共有レーン", () => {
  it("外したノートの写しの題・断片・節を出さない。他の写しは出る。印を外すと戻る", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { n: "excluded", k: "excluded" } });
    const context = (await retrieveWikiContext("質問"))!;
    expect(context).toContain("他の人のノート");
    expect(context).toContain("断片 s-other");
    expect(context).not.toContain("外した");
    expect(context).not.toContain("断片 s-n");
    expect(context).not.toContain("写しのナレッジの節");
    expect(readSourceForTool("外したノートの写し", new Map())).toMatch(/^Not found/);

    __setTrustFileForTest(emptyTrustFile());
    const restored = (await retrieveWikiContext("質問"))!;
    expect(restored).toContain("断片 s-n");
    expect(restored).toContain("写しのナレッジの節");
  });

  it("ゴミ箱のノート・素材の写しは、印が無くても題・断片・全文を出さない", async () => {
    const at = "2026-12-01T00:00:00Z";
    setAiGateIndexes({
      notes: [{ noteId: "n", sharedEntryId: "s-n", deletedAt: at }],
      media: [{ fileId: "m", sharedRef: { id: "s-k" }, deletedAt: at, archivedAt: at }],
      memos: [],
    });
    __setTrustFileForTest(emptyTrustFile());
    const context = (await retrieveWikiContext("質問"))!;
    expect(context).toContain("断片 s-other");
    expect(context).not.toContain("外した");
    expect(context).not.toContain("断片 s-n");
    expect(context).not.toContain("写しのナレッジの節");
    expect((await searchKnowledgeForTool("質問", 1)).text).not.toMatch(/断片 s-n|外した|写しのナレッジの節/);
    expect(readSourceForTool("外したノートの写し", new Map())).toMatch(/^Not found/);
  });

  it("外した素材の写しの題・断片・全文を出さない。印を外すと戻る", async () => {
    h.entries = [entry("s-m", "reference", "外した素材の写し"), entry("s-other", "note", "他の人のノート")];
    h.hits = [
      { kind: "shared", sourceId: "s-m", chunkId: "c", title: "外した素材の写し", text: "断片 s-m", score: 1 },
      { kind: "shared", sourceId: "s-other", chunkId: "c", title: "他の人のノート", text: "断片 s-other", score: 1 },
    ];
    setAiGateIndexes({ notes: [], media: [{ fileId: "m", sharedRef: { id: "s-m" } }], memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), media: { m: "excluded" } });
    const context = (await retrieveWikiContext("質問"))!;
    expect(context).toContain("断片 s-other");
    expect(context).not.toContain("外した素材の写し");
    expect(context).not.toContain("断片 s-m");
    expect(readSourceForTool("外した素材の写し", new Map())).toMatch(/^Not found/);

    __setTrustFileForTest(emptyTrustFile());
    expect((await retrieveWikiContext("質問"))!).toContain("断片 s-m");
  });
});
