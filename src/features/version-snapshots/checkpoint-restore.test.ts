import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { resetCheckpointStateForTest, restoreNoteToCheckpoint, writeWithCheckpoint } from "./checkpoint-capture";
import { listCheckpoints, loadCheckpoint } from "./checkpoint-store";
import { listSnapshots, takeSnapshot } from "./snapshot-store";

function setup(initial: GraphiumDocument) {
  const data = new Map<string, unknown>();
  let file = initial;
  const provider = {
    readAppData: async (key: string) => structuredClone(data.get(key) ?? null),
    writeAppData: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
    deleteAppData: async (key: string) => void data.delete(key),
    loadFile: async () => structuredClone(file),
  } as unknown as StorageProvider;
  return { provider, data, read: () => file, write: async (d: GraphiumDocument) => void (file = d) };
}

const doc = (text: string, modifiedAt: string) =>
  ({
    version: 6, title: "t", createdAt: modifiedAt, modifiedAt,
    pages: [{ id: "main", title: "t", blocks: [{ id: text ? "a" : "z", type: "paragraph", content: text ? [{ type: "text", text, styles: {} }] : [], children: [] }], labels: {}, provLinks: [], knowledgeLinks: [] }],
  }) as unknown as GraphiumDocument;

const textOf = (d: GraphiumDocument) => (d.pages[0].blocks[0] as any).content[0]?.text ?? "";

beforeEach(() => resetCheckpointStateForTest());

describe("控えから戻す", () => {
  it("全部消して自動保存しても元に戻り、戻し直せる。版の番号は増えない", async () => {
    const original = doc("大事な本文".repeat(60), "2026-01-01T00:00:00.000Z");
    const s = setup(original);
    await takeSnapshot(s.provider, "n", original, "版");
    const emptied = doc("", "2026-01-01T00:01:00.000Z");
    await writeWithCheckpoint({ provider: s.provider, noteId: "n", prev: s.read(), next: emptied }, async () => s.write(emptied));
    const [before] = await vi.waitFor(async () => {
      const list = await listCheckpoints(s.provider, "n");
      expect(list).toHaveLength(1);
      return list;
    });

    const restore = (checkpointId: string) =>
      restoreNoteToCheckpoint({ provider: s.provider, noteId: "n", checkpointId, write: s.write });
    expect((await restore(before.id)).status).toBe("restored");
    expect(textOf(s.read())).toBe("大事な本文".repeat(60));

    // 戻す前（空）の状態も控えに残り、戻し直せる
    const list = await listCheckpoints(s.provider, "n");
    const emptyOne = list.find((m) => m.id !== before.id)!;
    expect(emptyOne.reason).toBe("before_removal");
    expect((await loadCheckpoint(s.provider, emptyOne.id))?.modifiedAt).toBe(emptied.modifiedAt);
    await restore(emptyOne.id);
    expect(textOf(s.read())).toBe("");

    const versions = await listSnapshots(s.provider, "n");
    expect(versions.map((v) => v.version)).toEqual([1]);
  });

  it("戻す直前の状態を残せなければ戻さない", async () => {
    const original = doc("元の本文", "2026-01-01T00:00:00.000Z");
    const s = setup(original);
    await writeWithCheckpoint({ provider: s.provider, noteId: "n", prev: original, next: doc("次", "2026-01-01T00:01:00.000Z") }, async () => true);
    const [meta] = await vi.waitFor(async () => {
      const list = await listCheckpoints(s.provider, "n");
      expect(list).toHaveLength(1);
      return list;
    });
    await s.write(doc("別の本文", "2026-01-01T00:02:00.000Z"));
    s.provider.writeAppData = async () => { throw new Error("disk full"); };
    await expect(restoreNoteToCheckpoint({ provider: s.provider, noteId: "n", checkpointId: meta.id, write: s.write })).rejects.toThrow();
    expect(textOf(s.read())).toBe("別の本文");
  });

  it("控えの書き込みが固まっても、保存は終わる", async () => {
    const s = setup(doc("元", "2026-01-01T00:00:00.000Z"));
    s.provider.writeAppData = () => new Promise<void>(() => {});
    await expect(
      writeWithCheckpoint({ provider: s.provider, noteId: "hang", prev: s.read(), next: doc("次", "2026-01-01T00:01:00.000Z") }, async () => true),
    ).resolves.toBe(true);
  });
});
