import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerProvider, setActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { __resetAiGateForTest, isMediaExcludedFromAi, setAiGateIndexes } from "./ai-gate";
import {
  carryMediaTrust,
  isCopySourceExcluded,
  isMaterialCopySourceExcluded,
  isSharedCopySourceExcluded,
} from "./copy-mark";
import { TRUST_APP_DATA_KEY, type TrustFile } from "./trust-file-format";
import { __setTrustFileForTest } from "./trust-store";

/** appdata だけを持つ偽の保存先を、いま使っている保存先にする */
function useStorage(marks: Partial<TrustFile> | null) {
  const store = new Map<string, unknown>();
  if (marks) store.set(TRUST_APP_DATA_KEY, { version: 1, folders: {}, notes: {}, media: {}, ...marks });
  const flags = { failRead: false, failWrite: false };
  registerProvider({
    id: "copy-mark-test",
    getAuthState: () => ({ isSignedIn: true }),
    readAppData: async (key: string) => {
      if (flags.failRead) throw new Error("read failed");
      return store.get(key) ?? null;
    },
    writeAppData: async (key: string, data: unknown) => {
      if (flags.failWrite) throw new Error("write failed");
      store.set(key, JSON.parse(JSON.stringify(data)));
    },
  } as unknown as StorageProvider);
  setActiveProvider("copy-mark-test");
  return { flags, media: () => (store.get(TRUST_APP_DATA_KEY) as TrustFile | undefined)?.media ?? {} };
}

type Indexes = Parameters<typeof setAiGateIndexes>[0];

/** 索引がそろう前に聞く。そろうまで答えない（どちらにも決めつけない）ことを確かめて、答えを返す */
async function askBeforeIndexes<T>(ask: () => Promise<T>, indexes: Indexes): Promise<T> {
  let answered = false;
  const answer = ask().finally(() => (answered = true));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(answered).toBe(false);
  setAiGateIndexes(indexes);
  return answer;
}

beforeEach(() => {
  vi.restoreAllMocks();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("写す元のノートが外れているか", () => {
  it("自分の印でも、入っているフォルダの印でも、外れていると答える", async () => {
    useStorage({ folders: { 過去の記録: "excluded" }, notes: { own: "excluded", good: "trusted" } });
    expect(await isCopySourceExcluded({ noteId: "own" })).toBe(true);
    expect(await isCopySourceExcluded({ noteId: "n", noteContexts: ["過去の記録/2022"] })).toBe(true);
    expect(await isCopySourceExcluded({ noteId: "n", noteContexts: ["自分の試作"] })).toBe(false);
    // 「信頼できる」のノートの写しに、印は要らない
    expect(await isCopySourceExcluded({ noteId: "good" })).toBe(false);
  });

  it("元の資料がすべて外れて一緒に外れたページも、外れていると答える", async () => {
    useStorage({ notes: { old: "excluded" } });
    const page = { noteId: "claim", wikiKind: "claim", derivedFromNotes: ["old"] };
    const other = { noteId: "claim2", wikiKind: "claim", derivedFromNotes: ["new"] };
    const indexes = { notes: [{ noteId: "old" }, { noteId: "new" }, page, other], media: [], memos: [] };
    expect(await askBeforeIndexes(() => isCopySourceExcluded(page), indexes)).toBe(true);
    __resetAiGateForTest();
    expect(await askBeforeIndexes(() => isCopySourceExcluded(other), indexes)).toBe(false);
  });

  it("印が無ければ索引を待たずに答え、印を読めなければ例外にする", async () => {
    useStorage(null);
    expect(await isCopySourceExcluded({ noteId: "n" })).toBe(false);
    __setTrustFileForTest(null);
    useStorage(null).flags.failRead = true;
    await expect(isCopySourceExcluded({ noteId: "n" })).rejects.toThrow("read failed");
  });
});

describe("共有の写しの、手元にある元が外れているか", () => {
  it("同じ写しを指す元が 2 つあれば、どちらかが外れていれば外れていると答える。索引を待つ", async () => {
    useStorage({ notes: { second: "excluded" } });
    const indexes = {
      notes: [
        { noteId: "first", sharedEntryId: "shared-1" },
        { noteId: "second", sharedEntryId: "shared-1" },
        { noteId: "third", sharedEntryId: "shared-3" },
      ],
      media: [],
      memos: [],
    };
    expect(await askBeforeIndexes(() => isSharedCopySourceExcluded("shared-1"), indexes)).toBe(true);
    __resetAiGateForTest();
    expect(await askBeforeIndexes(() => isSharedCopySourceExcluded("shared-3"), indexes)).toBe(false);
    // ほかの人が共有した写し（手元に元が無い）
    expect(await isSharedCopySourceExcluded("someone-else")).toBe(false);
  });

  it("印が 1 つも無ければ、索引を待たない", async () => {
    useStorage(null);
    expect(await isSharedCopySourceExcluded("shared-1")).toBe(false);
  });
});

describe("中身をノートへ写す元の素材が外れているか", () => {
  it("自分の印・フォルダの印・ほかの版の印のどれでも、外れていると答える", async () => {
    useStorage({ folders: { 過去の記録: "excluded" }, media: { own: "excluded", v1: "excluded" } });
    const indexes = {
      notes: [],
      media: [
        { fileId: "own" },
        { fileId: "inFolder", noteContexts: ["過去の記録"] },
        { fileId: "v1" },
        { fileId: "v2", revisionOf: "v1" },
        { fileId: "free" },
      ],
      memos: [],
    };
    expect(await askBeforeIndexes(() => isMaterialCopySourceExcluded("free"), indexes)).toBe(false);
    expect(await Promise.all(["own", "inFolder", "v2"].map(isMaterialCopySourceExcluded))).toEqual([true, true, true]);
  });

  it("印が 1 つも無ければ索引を待たず、印を読めなければ例外にする", async () => {
    useStorage(null);
    expect(await isMaterialCopySourceExcluded("m")).toBe(false);
    __setTrustFileForTest(null);
    useStorage(null).flags.failRead = true;
    await expect(isMaterialCopySourceExcluded("m")).rejects.toThrow("read failed");
  });
});

describe("素材の新しい版に付ける印", () => {
  it("前の版の印を写す。印が無ければ何も書かない", async () => {
    const storage = useStorage({ media: { ex: "excluded", ok: "trusted" } });
    setAiGateIndexes({ notes: [], media: [{ fileId: "ex" }, { fileId: "ok" }, { fileId: "none" }], memos: [] });
    await carryMediaTrust("ex", "ex2");
    await carryMediaTrust("ok", "ok2");
    await carryMediaTrust("none", "none2");
    expect(storage.media()).toEqual({ ex: "excluded", ok: "trusted", ex2: "excluded", ok2: "trusted" });
  });

  it("前の前の版にだけ「参照しない」が付いているときも写す", async () => {
    const storage = useStorage({ media: { v1: "excluded" } });
    setAiGateIndexes({ notes: [], media: [{ fileId: "v1" }, { fileId: "v2", revisionOf: "v1" }], memos: [] });
    await carryMediaTrust("v2", "v3");
    expect(storage.media()).toEqual({ v1: "excluded", v3: "excluded" });
  });

  it("書けなくても例外にしない。版のつながりで外れたまま", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = useStorage({ media: { v1: "excluded" } });
    storage.flags.failWrite = true;
    await carryMediaTrust("v1", "v2");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(storage.media()).toEqual({ v1: "excluded" });
    setAiGateIndexes({ notes: [], media: [{ fileId: "v1" }, { fileId: "v2", revisionOf: "v1" }], memos: [] });
    expect(isMediaExcludedFromAi("v2")).toBe(true);
  });
});
