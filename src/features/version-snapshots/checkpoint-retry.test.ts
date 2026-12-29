// 控えを書けなかったとき・終了するときの扱い

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { flushEditorsBeforeExit } from "../../lib/flush-on-exit";
import { queuePeekSave, registerLivePeek } from "../../lib/peek-save-queue";
import { captureCheckpoint, forgetCheckpoints, resetCheckpointStateForTest } from "./checkpoint-capture";
import { listCheckpoints, loadCheckpoint } from "./checkpoint-store";

function memory() {
  const data = new Map<string, unknown>();
  const fail = { on: (_key: string) => false };
  const provider = {
    readAppData: async (key: string) => structuredClone(data.get(key) ?? null),
    writeAppData: async (key: string, value: unknown) => {
      if (fail.on(key)) throw new Error("quota");
      data.set(key, structuredClone(value));
    },
    deleteAppData: async (key: string) => void data.delete(key),
  } as unknown as StorageProvider;
  return { data, fail, provider };
}

const doc = (ids: number, at: number) =>
  ({
    version: 6, title: "t", createdAt: new Date(at).toISOString(), modifiedAt: new Date(at).toISOString(),
    pages: [{ id: "m", title: "t", labels: {}, provLinks: [], knowledgeLinks: [], blocks: Array.from({ length: ids }, (_, i) => ({ id: `b${i}`, type: "paragraph", content: [{ type: "text", text: "x", styles: {} }], children: [] })) }],
  }) as unknown as GraphiumDocument;

const NOW = new Date(2026, 5, 15, 12).getTime();
const sizes = async (provider: StorageProvider) =>
  Promise.all((await listCheckpoints(provider, "n", NOW)).map(async (m) => (await loadCheckpoint(provider, m.id))!.pages[0].blocks.length));

beforeEach(() => {
  resetCheckpointStateForTest();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("控えを書けなかったとき", () => {
  it("写しを持ち、次の保存で書く。後の普通の控えは「消す前」を押し出さない", async () => {
    const { provider, fail, data } = memory();
    fail.on = () => true;
    await captureCheckpoint({ provider, noteId: "n", prev: doc(10, NOW - 1000), next: doc(1, NOW), now: NOW });
    await captureCheckpoint({ provider, noteId: "n", prev: doc(1, NOW), next: doc(2, NOW + 1), now: NOW + 1 });
    fail.on = () => false;
    await captureCheckpoint({ provider, noteId: "n", prev: doc(2, NOW + 1), next: doc(3, NOW + 2), now: NOW + 2 });
    expect(await sizes(provider)).toContain(10);
    // 書けた写しは捨てる
    const count = data.size;
    await captureCheckpoint({ provider, noteId: "n", prev: doc(3, NOW + 2), next: doc(4, NOW + 3), now: NOW + 3 });
    expect(data.size).toBe(count);
  });

  it("完全に削除したら、持っている写しも捨てる", async () => {
    const { provider, fail, data } = memory();
    fail.on = () => true;
    await captureCheckpoint({ provider, noteId: "n", prev: doc(10, NOW - 1000), next: doc(1, NOW), now: NOW });
    fail.on = () => false;
    await forgetCheckpoints(provider, "n");
    await captureCheckpoint({ provider, noteId: "n", prev: null, next: doc(1, NOW), now: NOW + 1 });
    expect(data.size).toBe(0);
  });

  it("一覧を書けなければ、書いた全文を残さない", async () => {
    const { provider, fail, data } = memory();
    fail.on = (key) => key.startsWith("checkpoint-index_");
    await captureCheckpoint({ provider, noteId: "n", prev: doc(2, NOW - 1000), next: doc(3, NOW), now: NOW });
    expect(data.size).toBe(0);
  });
});

describe("終了するとき", () => {
  it("終了の書き出しで始まった控えが書き終わるまで待つ", async () => {
    const { provider, data } = memory();
    const write = provider.writeAppData!;
    provider.writeAppData = async (key, value) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return write(key, value);
    };
    let flushed = false;
    const off = registerLivePeek("n", {
      pendingSaves: () => null,
      hasUnsaved: () => !flushed,
      hasUndecided: () => false,
      flush: () => {
        if (flushed) return;
        flushed = true;
        // 本物の保存と同じく、控えは保存の列の中で少し後に始まる
        void queuePeekSave("n", doc(3, NOW), async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          void captureCheckpoint({ provider, noteId: "n", prev: doc(2, NOW - 1000), next: doc(3, NOW), now: NOW });
          return doc(3, NOW);
        });
      },
    } as unknown as Parameters<typeof registerLivePeek>[1]);
    await flushEditorsBeforeExit();
    off?.();
    expect(data.has("checkpoint-index_n")).toBe(true);
  });
});
