import { beforeEach, describe, expect, it } from "vitest";
import type { StorageProvider } from "../../lib/storage/types";
import {
  __setTrustFileForTest,
  ensureTrustFile,
  getTrustFileSnapshot,
  isTrustFileLoaded,
  loadTrustFileForDisplay,
  removeFolderTrust,
  renameFolderTrust,
  setFolderTrust,
  setMediaTrust,
  setNotesTrust,
  subscribeTrustFile,
} from "./trust-store";
import { TRUST_APP_DATA_KEY } from "./trust-file-format";

/** appdata を Map に持つだけの偽プロバイダ */
function fakeProvider(initial?: unknown, opts: { failRead?: boolean; failWrite?: boolean } = {}) {
  const store = new Map<string, unknown>();
  if (initial !== undefined) store.set(TRUST_APP_DATA_KEY, initial);
  const flags = { ...opts };
  const provider = {
    readAppData: async (key: string) => {
      if (flags.failRead) throw new Error("read failed");
      return store.get(key) ?? null;
    },
    writeAppData: async (key: string, data: unknown) => {
      if (flags.failWrite) throw new Error("write failed");
      store.set(key, JSON.parse(JSON.stringify(data)));
    },
  } as unknown as StorageProvider;
  return { provider, store, flags };
}

beforeEach(() => {
  __setTrustFileForTest(null);
});

describe("読み込み", () => {
  it("ファイルが無ければ空で確定する", async () => {
    const { provider } = fakeProvider();
    const file = await ensureTrustFile(provider);
    expect(file.folders).toEqual({});
    expect(isTrustFileLoaded()).toBe(true);
  });

  it("保存済みの印を読む", async () => {
    const { provider } = fakeProvider({ version: 1, folders: { 過去の記録: "excluded" }, notes: { n1: "trusted" }, media: {} });
    const file = await ensureTrustFile(provider);
    expect(file.folders).toEqual({ 過去の記録: "excluded" });
    expect(getTrustFileSnapshot().notes).toEqual({ n1: "trusted" });
  });

  it("読み込みの失敗は例外にし、空として確定しない（次に読み直せる）", async () => {
    const { provider, flags } = fakeProvider({ version: 1, folders: { a: "excluded" } }, { failRead: true });
    await expect(ensureTrustFile(provider)).rejects.toThrow();
    expect(isTrustFileLoaded()).toBe(false);
    flags.failRead = false;
    expect((await ensureTrustFile(provider)).folders).toEqual({ a: "excluded" });
  });

  it("表示用の読み込みは、失敗しても空を返すだけで確定しない", async () => {
    const { provider } = fakeProvider(undefined, { failRead: true });
    expect((await loadTrustFileForDisplay(provider)).folders).toEqual({});
    expect(isTrustFileLoaded()).toBe(false);
  });
});

describe("印を付ける・外す", () => {
  it("フォルダの印は小文字の鍵で保存する", async () => {
    const { provider, store } = fakeProvider();
    await setFolderTrust(" Papers ", "trusted", provider);
    expect((store.get(TRUST_APP_DATA_KEY) as { folders: unknown }).folders).toEqual({ papers: "trusted" });
  });

  it("null で印なしに戻す", async () => {
    const { provider, store } = fakeProvider({ version: 1, folders: { a: "excluded" }, notes: {}, media: {} });
    await setFolderTrust("A", null, provider);
    expect((store.get(TRUST_APP_DATA_KEY) as { folders: unknown }).folders).toEqual({});
  });

  it("ノートと素材にまとめて付ける", async () => {
    const { provider } = fakeProvider();
    await setNotesTrust(["n1", "n2"], "excluded", provider);
    await setMediaTrust(["m1"], "trusted", provider);
    await setNotesTrust(["n2"], null, provider);
    const file = getTrustFileSnapshot();
    expect(file.notes).toEqual({ n1: "excluded" });
    expect(file.media).toEqual({ m1: "trusted" });
  });

  it("書けなかったら例外にし、印は変えない", async () => {
    const { provider } = fakeProvider({ version: 1, folders: {}, notes: {}, media: {} }, { failWrite: true });
    await expect(setFolderTrust("a", "excluded", provider)).rejects.toThrow();
    expect(getTrustFileSnapshot().folders).toEqual({});
  });

  it("変わらない操作では書かない", async () => {
    const { provider, store } = fakeProvider({ version: 1, folders: { a: "excluded" }, notes: {}, media: {} });
    const before = store.get(TRUST_APP_DATA_KEY);
    await setFolderTrust("a", "excluded", provider);
    expect(store.get(TRUST_APP_DATA_KEY)).toBe(before);
  });

  it("変わると購読者に知らせる", async () => {
    const { provider } = fakeProvider();
    await ensureTrustFile(provider);
    let calls = 0;
    const off = subscribeTrustFile(() => {
      calls += 1;
    });
    await setFolderTrust("a", "trusted", provider);
    off();
    await setFolderTrust("b", "trusted", provider);
    expect(calls).toBe(1);
  });
});

describe("フォルダの改名と削除", () => {
  it("改名すると印も移り、子フォルダの印も追従する", async () => {
    const { provider } = fakeProvider({
      version: 1,
      folders: { 過去の記録: "excluded", "過去の記録/確かめた結果": "trusted", 文献: "trusted" },
      notes: {},
      media: {},
    });
    await renameFolderTrust("過去の記録", "先輩の記録", provider);
    expect(getTrustFileSnapshot().folders).toEqual({
      先輩の記録: "excluded",
      "先輩の記録/確かめた結果": "trusted",
      文献: "trusted",
    });
  });

  it("移した先に印があり食い違えば「参照しない」を残す", async () => {
    const { provider } = fakeProvider({ version: 1, folders: { a: "excluded", b: "trusted" }, notes: {}, media: {} });
    await renameFolderTrust("a", "b", provider);
    expect(getTrustFileSnapshot().folders).toEqual({ b: "excluded" });
  });

  it("名前が前方一致するだけの別フォルダは動かさない", async () => {
    const { provider } = fakeProvider({ version: 1, folders: { 文献: "trusted", 文献メモ: "excluded" }, notes: {}, media: {} });
    await renameFolderTrust("文献", "論文", provider);
    expect(getTrustFileSnapshot().folders).toEqual({ 論文: "trusted", 文献メモ: "excluded" });
  });

  it("削除すると、そのフォルダと子の印を除く", async () => {
    const { provider } = fakeProvider({
      version: 1,
      folders: { 過去の記録: "excluded", "過去の記録/2022": "trusted", 文献: "trusted" },
      notes: { n1: "excluded" },
      media: {},
    });
    await removeFolderTrust("過去の記録", provider);
    const file = getTrustFileSnapshot();
    expect(file.folders).toEqual({ 文献: "trusted" });
    expect(file.notes).toEqual({ n1: "excluded" });
  });
});
