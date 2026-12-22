import { beforeEach, describe, expect, it } from "vitest";
import type { StorageProvider } from "../../lib/storage/types";
import {
  __setTrustFileForTest,
  clearTrustFileCache,
  copyFolderTrust,
  dropFolderTrustKeys,
  ensureTrustFile,
  getTrustFileSnapshot,
  isTrustFileLoaded,
  loadTrustFileForDisplay,
  reloadTrustFile,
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

  // 実際の保存先（デスクトップの filesystem・セルフホストの server-fs）の readAppData は、
  // 読み取りの失敗も壊れた JSON も null で返す。それを「印なし」と読むと、外したはずの資料が
  // AI に渡り、次に印を付けたときに残りの印を空から上書きして消す（push 前の点検で見つかった穴）
  it("失敗を null で返す保存先でも、読めないときは空として確定しない・上書きしない", async () => {
    const saved = { version: 1, folders: { 過去の記録: "excluded" }, notes: {}, media: {} };
    const store = new Map<string, unknown>([[TRUST_APP_DATA_KEY, saved]]);
    let broken = true;
    const provider = {
      readAppData: async () => (broken ? null : store.get(TRUST_APP_DATA_KEY) ?? null),
      readAppDataStrict: async () => {
        if (broken) throw new Error("unreadable");
        return store.get(TRUST_APP_DATA_KEY) ?? null;
      },
      writeAppData: async (key: string, data: unknown) => {
        store.set(key, data);
      },
    } as unknown as StorageProvider;

    await expect(ensureTrustFile(provider)).rejects.toThrow();
    expect(isTrustFileLoaded()).toBe(false);
    await expect(setFolderTrust("別のフォルダ", "trusted", provider)).rejects.toThrow();
    expect(store.get(TRUST_APP_DATA_KEY)).toBe(saved);

    broken = false;
    expect((await ensureTrustFile(provider)).folders).toEqual({ 過去の記録: "excluded" });
  });

  it("中身がオブジェクトでないときは、空として確定しない", async () => {
    for (const bad of ["oops", 42, [1, 2]]) {
      __setTrustFileForTest(null);
      const { provider } = fakeProvider(bad);
      await expect(ensureTrustFile(provider), String(bad)).rejects.toThrow();
      expect(isTrustFileLoaded()).toBe(false);
    }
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

describe("別の端末の印を消さない", () => {
  it("手元の写しが古くても、保存先の最新に今回の変更を当てて書く", async () => {
    const { provider, store } = fakeProvider({ version: 1, folders: {}, notes: {}, media: {} });
    await ensureTrustFile(provider);
    store.set(TRUST_APP_DATA_KEY, { version: 1, folders: { 過去の記録: "excluded" }, notes: {}, media: {} });
    await setNotesTrust(["n1"], "trusted", provider);
    expect(store.get(TRUST_APP_DATA_KEY)).toMatchObject({ folders: { 過去の記録: "excluded" }, notes: { n1: "trusted" } });
  });

  it("続けて付けた印が、互いを消さない", async () => {
    const { provider, store } = fakeProvider();
    await Promise.all([setNotesTrust(["n1"], "excluded", provider), setMediaTrust(["f1"], "excluded", provider)]);
    expect(store.get(TRUST_APP_DATA_KEY)).toMatchObject({ notes: { n1: "excluded" }, media: { f1: "excluded" } });
  });

  it("読み直しに失敗したら、書かずに例外", async () => {
    const { provider, store, flags } = fakeProvider({ version: 1, folders: { a: "excluded" }, notes: {}, media: {} });
    await ensureTrustFile(provider);
    flags.failRead = true;
    await expect(setNotesTrust(["n1"], "trusted", provider)).rejects.toThrow();
    expect(store.get(TRUST_APP_DATA_KEY)).toEqual({ version: 1, folders: { a: "excluded" }, notes: {}, media: {} });
  });
});

describe("読み込みと書き込みが重なるとき", () => {
  /** 最初の読み込みだけを release まで止めるプロバイダ */
  function slowFirstRead() {
    const mem: { v: unknown } = { v: null };
    let release!: () => void;
    let reads = 0;
    const provider = {
      readAppDataStrict: async () => {
        const snap = mem.v;
        if (reads++ === 0) await new Promise<void>((r) => (release = r));
        return snap;
      },
      writeAppData: async (_k: string, d: unknown) => {
        mem.v = JSON.parse(JSON.stringify(d));
      },
    } as unknown as StorageProvider;
    return { provider, release: () => release() };
  }

  it("読み込み中に付けた印を、遅れて届いた古い中身で上書きしない", async () => {
    const { provider, release } = slowFirstRead();
    const first = ensureTrustFile(provider);
    await setNotesTrust(["n-new"], "excluded", provider);
    release();
    expect((await first).notes).toEqual({ "n-new": "excluded" });
    expect(getTrustFileSnapshot().notes).toEqual({ "n-new": "excluded" });
  });

  it("読み込み中に捨てられたら、古い中身を置かずに例外", async () => {
    const { provider, release } = slowFirstRead();
    const first = ensureTrustFile(provider);
    clearTrustFileCache();
    release();
    await expect(first).rejects.toThrow();
    expect(isTrustFileLoaded()).toBe(false);
  });
});

describe("改名の途中", () => {
  it("移し終えるまで、旧名と新名のどちらにも「参照しない」が効く", async () => {
    const { provider } = fakeProvider({ version: 1, folders: { 旧: "excluded", "旧/子": "trusted" }, notes: {}, media: {} });
    const obsolete = await copyFolderTrust("旧", "新", provider);
    // ここで中身の移動が失敗しても、この状態で残る
    expect(getTrustFileSnapshot().folders).toEqual({ 旧: "excluded", "旧/子": "trusted", 新: "excluded", "新/子": "trusted" });
    await dropFolderTrustKeys(obsolete, provider);
    expect(getTrustFileSnapshot().folders).toEqual({ 新: "excluded", "新/子": "trusted" });
  });
});

describe("reloadTrustFile", () => {
  beforeEach(() => clearTrustFileCache());

  it("読んだあとに別の端末で付いた印を拾う", async () => {
    const { provider, store } = fakeProvider();
    await ensureTrustFile(provider);
    store.set(TRUST_APP_DATA_KEY, { version: 1, folders: { 秘密: "excluded" }, notes: {}, media: {} });
    expect((await reloadTrustFile(provider)).folders).toEqual({ 秘密: "excluded" });
    expect(getTrustFileSnapshot().folders).toEqual({ 秘密: "excluded" });
  });

  it("読めなければ例外（手元の写しで判定しない）", async () => {
    const { provider, flags } = fakeProvider();
    await ensureTrustFile(provider);
    flags.failRead = true;
    await expect(reloadTrustFile(provider)).rejects.toThrow();
  });
});
