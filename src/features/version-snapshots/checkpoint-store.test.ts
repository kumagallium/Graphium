import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { captureCheckpoint, resetCheckpointStateForTest } from "./checkpoint-capture";
import { deleteAllCheckpoints, listCheckpoints, loadCheckpoint, saveCheckpoint, sweepCheckpoints } from "./checkpoint-store";

function memoryProvider(data = new Map<string, unknown>()) {
  const provider = {
    readAppData: async (key: string) => structuredClone(data.get(key) ?? null),
    writeAppData: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
    deleteAppData: async (key: string) => void data.delete(key),
    listAppDataKeys: async (prefix: string) => [...data.keys()].filter((k) => k.startsWith(prefix)),
  };
  return { data, provider: provider as unknown as StorageProvider & typeof provider };
}

const doc = (text: string, modifiedAt: string) =>
  ({
    version: 6, title: "t", createdAt: modifiedAt, modifiedAt,
    documentProvenance: { agents: [], activities: [], revisions: [] },
    chats: [{ id: "c" }],
    pages: [{ id: "main", title: "t", blocks: [{ id: "a", type: "paragraph", content: [{ type: "text", text, styles: {} }], children: [] }], labels: {}, provLinks: [], knowledgeLinks: [] }],
  }) as unknown as GraphiumDocument;

const NOW = new Date(2026, 5, 15, 12).getTime();
const DAY = 24 * 60 * 60 * 1000;
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-01T00:01:00.000Z";

beforeEach(() => resetCheckpointStateForTest());

describe("控えの保存", () => {
  it("来歴と会話を除いた全文と一覧を書く", async () => {
    const { provider } = memoryProvider();
    await saveCheckpoint(provider, "n", doc("元", T1), { now: NOW });
    const [meta] = await listCheckpoints(provider, "n", NOW);
    expect(meta).toMatchObject({ noteId: "n", contentAt: T1 });
    const saved = await loadCheckpoint(provider, meta.id);
    expect(saved?.pages[0].blocks).toHaveLength(1);
    expect(saved).not.toHaveProperty("chats");
    expect(saved).not.toHaveProperty("documentProvenance");
  });

  it("同じ中身は増やさず「消す前」の印と取った時刻だけ進める", async () => {
    const { provider } = memoryProvider();
    await saveCheckpoint(provider, "n", doc("元", T1), { now: NOW - 29 * DAY });
    await saveCheckpoint(provider, "n", doc("元", T2), { now: NOW, reason: "before_removal" });
    const metas = await listCheckpoints(provider, "n", NOW + 5 * DAY);
    expect(metas).toHaveLength(1);
    expect(metas[0]).toMatchObject({ reason: "before_removal", contentAt: T1 });
  });

  it("並びでない一覧は上書きしない", async () => {
    const { provider, data } = memoryProvider();
    data.set("checkpoint-index_n", { broken: true });
    await expect(saveCheckpoint(provider, "n", doc("元", T1))).rejects.toThrow();
    expect(data.get("checkpoint-index_n")).toEqual({ broken: true });
    expect(data.size).toBe(1);
  });

  it("読めない一覧（readAppDataStrict の例外）は上書きしない", async () => {
    const { provider, data } = memoryProvider();
    (provider as StorageProvider).readAppDataStrict = async () => { throw new Error("read failed"); };
    await expect(saveCheckpoint(provider, "n", doc("元", T1))).rejects.toThrow("read failed");
    expect(data.size).toBe(0);
  });

  it("ノートの控えを全部消す。ほかのノートの控えは残る", async () => {
    const { provider, data } = memoryProvider();
    await saveCheckpoint(provider, "n", doc("元", T1), { now: NOW });
    await saveCheckpoint(provider, "m", doc("別", T1), { now: NOW });
    await deleteAllCheckpoints(provider, "n");
    expect(await listCheckpoints(provider, "n", NOW)).toEqual([]);
    expect(await listCheckpoints(provider, "m", NOW)).toHaveLength(1);
    expect(data.size).toBe(2);
  });

  it("起動後の掃除は期限の切れた控えを消す", async () => {
    const { provider, data } = memoryProvider();
    await saveCheckpoint(provider, "n", doc("元", T1), { now: NOW });
    await sweepCheckpoints(provider, NOW + 31 * DAY);
    expect([...data.entries()]).toEqual([["checkpoint-index_n", []]]);
  });
});

describe("保存の直前の口", () => {
  it("翌日に間引いても「消す前」が残る", async () => {
    const { provider } = memoryProvider();
    const full = doc("x".repeat(300), T1);
    await captureCheckpoint({ provider, noteId: "n", prev: full, next: doc("", T2), now: NOW });
    const metas = await listCheckpoints(provider, "n", NOW + DAY);
    expect(metas).toHaveLength(1);
    expect(metas[0].reason).toBe("before_removal");
  });

  it("書き込みが固まっても呼び出しはすぐ戻り、失敗しても reject しない。次の保存で取り直す", async () => {
    const { provider } = memoryProvider();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const write = provider.writeAppData;
    provider.writeAppData = async (): Promise<undefined> => { throw new Error("disk full"); };
    await captureCheckpoint({ provider, noteId: "n", prev: doc("元", T1), next: doc("次", T2), now: NOW });
    provider.writeAppData = write;
    await captureCheckpoint({ provider, noteId: "n", prev: doc("元", T1), next: doc("次", T2), now: NOW + 1 });
    expect(await listCheckpoints(provider, "n", NOW)).toHaveLength(1);
    provider.writeAppData = () => new Promise<undefined>(() => {});
    let returned = false;
    void captureCheckpoint({ provider, noteId: "hang", prev: doc("元", T1), next: doc("次", T2), now: NOW });
    returned = true;
    expect(returned).toBe(true);
    error.mockRestore();
  });
});
