// 共有ナレッジの手元埋め込み（shared-embeddings）のテスト
// - id|hash の印で「未埋め込みのものだけ」埋め込む（同じ hash なら本文も読まない）
// - hash が変われば作り直す。埋め込みエンジン（設定）が変わっても作り直す。古い hash だけの記録も 1 度作り直す
// - 共有から消えた id は embeddingStore から掃除する
// - hash 不一致（verified=false）は埋め込まずに掃除し、hash が変わるまで再試行しない
// - 埋め込みが投げても止まらず、その id は記録しない（次回やり直す）
//
// embedWikiSections（ネットワーク）と embeddingStore（IndexedDB）はモックする。

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SharedEntry, SharedEntryType } from "../../lib/storage/shared";

const embedWikiSections = vi.hoisted(() => vi.fn(async () => {}));
const deleteByDocument = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../wiki/wiki-service", () => ({ embedWikiSections }));
vi.mock("../../lib/embedding-store", () => ({ embeddingStore: { deleteByDocument } }));
const engine = vi.hoisted(() => ({ current: { kind: "local", name: "bge-m3", implicit: true } as { kind: "local"; name: string; implicit: boolean } | { kind: "api"; embeddingModel: string } }));
vi.mock("../embedding/client", () => ({ currentEmbeddingEngine: () => engine.current }));

import { syncSharedKnowledgeEmbeddings } from "./shared-embeddings";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

const EMBEDDED_KEY = "graphium-shared-embedded";
/** 既定のエンジン（local:bge-m3）での記録値 */
const mark = (hash: string, key = "local:bge-m3") => `${hash}#${key}`;

/** localStorage が無い Node 環境用の最小実装 */
function stubLocalStorage(initial: Record<string, string> = {}): Map<string, string> {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  return store;
}

const entry = (id: string, hash: string, type: SharedEntryType = "knowledge"): SharedEntry =>
  ({
    id,
    type,
    author: { name: "Ada", email: "a@b.co" },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    hash,
    prov: { derived_from: [] },
    extra: { title: `K-${id}` },
  }) as SharedEntry;

const docBody = (title: string): Uint8Array =>
  new TextEncoder().encode(JSON.stringify({ title, pages: [{ id: "p1", blocks: [] }] }));

const reader = (verified = true) =>
  vi.fn(async (e: SharedEntry) => ({ body: docBody(e.id), verified }));

beforeEach(() => {
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(emptyTrustFile());
  embedWikiSections.mockClear();
  deleteByDocument.mockClear();
  engine.current = { kind: "local", name: "bge-m3", implicit: true };
});

describe("syncSharedKnowledgeEmbeddings", () => {
  it("未埋め込みの共有ナレッジだけを埋め込み、id → hash を記録する", async () => {
    const store = stubLocalStorage();
    const read = reader();

    const r = await syncSharedKnowledgeEmbeddings([entry("k1", "h1"), entry("k2", "h2")], read);

    expect(r.embedded.sort()).toEqual(["k1", "k2"]);
    expect(embedWikiSections).toHaveBeenCalledTimes(2);
    expect(embedWikiSections.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["k1", "k2"]);
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k1: mark("h1"), k2: mark("h2") });
  });

  it("埋め込みエンジン（設定）が変わると、同じ hash でも作り直して記録を更新する", async () => {
    const store = stubLocalStorage({ [EMBEDDED_KEY]: JSON.stringify({ k1: mark("h1", "api:text-embedding-3-small") }) });
    const read = reader();

    const r = await syncSharedKnowledgeEmbeddings([entry("k1", "h1")], read);

    expect(r.embedded).toEqual(["k1"]);
    expect(embedWikiSections).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k1: mark("h1") });

    // API に切り替えたら、また作り直す
    engine.current = { kind: "api", embeddingModel: "text-embedding-3-small" };
    embedWikiSections.mockClear();
    const r2 = await syncSharedKnowledgeEmbeddings([entry("k1", "h1")], read);
    expect(r2.embedded).toEqual(["k1"]);
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k1: mark("h1", "api:text-embedding-3-small") });
  });

  it("古い記録（hash だけ）は 1 度作り直し、新しい形で記録する", async () => {
    const store = stubLocalStorage({ [EMBEDDED_KEY]: JSON.stringify({ k1: "h1" }) });
    const r = await syncSharedKnowledgeEmbeddings([entry("k1", "h1")], reader());
    expect(r.embedded).toEqual(["k1"]);
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k1: mark("h1") });
  });

  it("hash が同じなら本文も読まない。変わったら作り直す", async () => {
    stubLocalStorage({ [EMBEDDED_KEY]: JSON.stringify({ k1: mark("h1"), k2: mark("h2") }) });
    const read = reader();

    const r = await syncSharedKnowledgeEmbeddings([entry("k1", "h1"), entry("k2", "h2-new")], read);

    expect(r.embedded).toEqual(["k2"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(embedWikiSections).toHaveBeenCalledTimes(1);
  });

  it("共有ライブラリから消えた id は埋め込みを消す（スイッチ OFF の空配列も同じ）", async () => {
    const store = stubLocalStorage({ [EMBEDDED_KEY]: JSON.stringify({ k1: mark("h1"), gone: mark("h9") }) });

    const r = await syncSharedKnowledgeEmbeddings([entry("k1", "h1")], reader());

    expect(r.removed).toEqual(["gone"]);
    expect(deleteByDocument).toHaveBeenCalledWith("gone");
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k1: mark("h1") });

    deleteByDocument.mockClear();
    const off = await syncSharedKnowledgeEmbeddings([], reader());
    expect(off.removed).toEqual(["k1"]);
    expect(embedWikiSections).not.toHaveBeenCalled();
  });

  it("knowledge 以外の共有エントリは対象外", async () => {
    stubLocalStorage();
    const read = reader();

    const r = await syncSharedKnowledgeEmbeddings(
      [entry("n1", "h1", "note"), entry("r1", "h2", "reference")],
      read,
    );

    expect(r.embedded).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    expect(embedWikiSections).not.toHaveBeenCalled();
  });

  it("hash 不一致は埋め込まずに掃除し、その hash では再試行しない", async () => {
    const store = stubLocalStorage();
    const read = reader(false);

    await syncSharedKnowledgeEmbeddings([entry("k1", "h1")], read);
    expect(embedWikiSections).not.toHaveBeenCalled();
    expect(deleteByDocument).toHaveBeenCalledWith("k1");
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k1: mark("h1") });

    // 同じ hash のままなら本文も読まない
    read.mockClear();
    await syncSharedKnowledgeEmbeddings([entry("k1", "h1")], read);
    expect(read).not.toHaveBeenCalled();
  });

  it("埋め込みが投げても止まらず、その id は記録しない（次回やり直す）", async () => {
    const store = stubLocalStorage();
    embedWikiSections.mockImplementationOnce(async () => {
      throw new Error("embed api down");
    });

    const r = await syncSharedKnowledgeEmbeddings([entry("k1", "h1"), entry("k2", "h2")], reader());

    expect(r.failed).toEqual(["k1"]);
    expect(r.embedded).toEqual(["k2"]);
    expect(JSON.parse(store.get(EMBEDDED_KEY)!)).toEqual({ k2: mark("h2") });
  });
});

describe("「参照しない」のノートの写し", () => {
  it("埋め込みのモデルへ送らず、記録もしない。印を外すと次の回で作る", async () => {
    stubLocalStorage();
    setAiGateIndexes({ notes: [{ noteId: "n", sharedEntryId: "k1" }], media: [], memos: [] });
    __setTrustFileForTest({ ...emptyTrustFile(), notes: { n: "excluded" } });
    const entries = [entry("k1", "h1"), entry("k2", "h2")];

    expect((await syncSharedKnowledgeEmbeddings(entries, reader())).embedded).toEqual(["k2"]);
    expect(embedWikiSections.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["k2"]);

    __setTrustFileForTest(emptyTrustFile());
    expect((await syncSharedKnowledgeEmbeddings(entries, reader())).embedded).toEqual(["k1"]);
  });
});
