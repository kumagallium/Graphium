// LocalStorageProvider の appData 一覧・削除（fake-indexeddb）

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { LocalStorageProvider } from "./local";
import type { GraphiumDocument } from "../../document-types";

let provider: LocalStorageProvider;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  provider = new LocalStorageProvider();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listAppDataKeys / deleteAppData", () => {
  it("prefix で始まるキーだけを接頭辞なしで返す", async () => {
    await provider.writeAppData!("maint-run-a", { a: 1 });
    await provider.writeAppData!("maint-run-b", { b: 1 });
    await provider.writeAppData!("maint-copy-a", { c: 1 });
    await provider.writeAppData!("snapshot:x", { d: 1 });
    const keys = await provider.listAppDataKeys!("maint-run-");
    expect(keys.sort()).toEqual(["maint-run-a", "maint-run-b"]);
  });

  it("該当が無ければ空配列", async () => {
    expect(await provider.listAppDataKeys!("none-")).toEqual([]);
  });

  it("delete で実際に消え、無いキーの削除は成功する", async () => {
    await provider.writeAppData!("k1", { v: 1 });
    await provider.deleteAppData!("k1");
    expect(await provider.readAppData!("k1")).toBeNull();
    expect(await provider.listAppDataKeys!("k")).toEqual([]);
    await expect(provider.deleteAppData!("k1")).resolves.toBeUndefined();
  });

  it("`:` 入りの既存キーは列挙しない", async () => {
    await provider.writeAppData!("snapshot:x", { a: 1 });
    await provider.writeAppData!("snapshot-y", { a: 1 });
    expect(await provider.listAppDataKeys!("snapshot")).toEqual(["snapshot-y"]);
  });

  it("不正なキー・prefix は拒否する（空 prefix を含む）", async () => {
    await expect(provider.listAppDataKeys!("")).rejects.toThrow();
    await expect(provider.listAppDataKeys!("a:b")).rejects.toThrow();
    await expect(provider.deleteAppData!("a/b")).rejects.toThrow();
    await expect(provider.deleteAppData!("")).rejects.toThrow();
  });
});

describe("listFiles", () => {
  const doc = (title: string) => ({ version: 5, title, pages: [{ id: "p", title, blocks: [] }] }) as unknown as GraphiumDocument;

  it("通常ノートだけを返す。ナレッジ・スキル・アプリのデータは専用の口から読める", async () => {
    const noteId = await provider.createFile("ノート", doc("ノート"));
    const wikiId = await provider.createWikiFile("ナレッジ", doc("ナレッジ"));
    const skillId = await provider.createSkillFile("スキル", doc("スキル"));
    // 起動時に作られるナレッジスキーマは、固定の id で保存される
    await provider.saveSkillFile("knowledge-schema", doc("スキーマ"));
    await provider.writeAppData("k", {});

    expect((await provider.listFiles()).map((f) => f.id)).toEqual([noteId]);
    expect((await provider.listWikiFiles()).map((f) => f.id)).toEqual([wikiId]);
    expect((await provider.listSkillFiles()).map((f) => f.id).sort()).toEqual([skillId, "knowledge-schema"].sort());
    expect((await provider.loadSkillFile(skillId)).title).toBe("スキル");
  });
});

describe("extractFileId", () => {
  it("local-media:// の id を取り出す。別の形式は null", () => {
    expect(provider.extractFileId("local-media://m1")).toBe("m1");
    expect(provider.extractFileId("https://example.com/a.png")).toBeNull();
  });

  it("文字列でない url（他人の JSON のブロックから来る）は null。投げない", () => {
    for (const bad of [5, 0, true, null, undefined, ["local-media://m1"], { a: 1 }]) {
      expect(provider.extractFileId(bad as unknown as string)).toBeNull();
    }
  });
});
