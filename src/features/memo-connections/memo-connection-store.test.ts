import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MEMO_CONNECTION_LOG_LIMIT,
  __resetMemoConnectionStoreForTest,
  __setMemoConnectionProviderForTest,
  applyDismiss,
  applyKeep,
  applyNote,
  createEmptyMemoConnectionFile,
  dismissMemoConnection,
  ensureMemoConnectionsLoaded,
  memoConnectionKey,
  parseMemoConnectionFile,
  setMemoConnectionKept,
  setMemoConnectionNote,
  type MemoConnectionFile,
} from "./memo-connection-store";

/** appData を 1 キーだけ持つ偽の保存先 */
function fakeProvider(initial: unknown = null) {
  const state = { data: initial as unknown, exists: initial !== null && initial !== undefined, writes: 0, readError: null as Error | null, writeError: null as Error | null };
  const provider = {
    readAppData: vi.fn(async () => {
      if (state.readError) throw state.readError;
      return state.data;
    }),
    writeAppData: vi.fn(async (_key: string, data: unknown) => {
      if (state.writeError) throw state.writeError;
      state.writes++;
      state.data = JSON.parse(JSON.stringify(data));
      state.exists = true;
    }),
    // 在るかどうかは読めるかどうかと別に持つ（読み込みの失敗を null で返す保存先の再現用）
    listAppDataKeys: vi.fn(async () => (state.exists ? ["memo-connections"] : [])),
  };
  return { provider, state };
}

const AT = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  __setMemoConnectionProviderForTest(null);
  vi.restoreAllMocks();
});

describe("memoConnectionKey", () => {
  it("向きを持たない（並べ替えても同じキー）", () => {
    expect(memoConnectionKey("b", "a")).toBe("a|b");
    expect(memoConnectionKey("a", "b")).toBe(memoConnectionKey("b", "a"));
  });
});

describe("parseMemoConnectionFile", () => {
  it("null・壊れた形・知らない版は空として読む", () => {
    for (const raw of [null, undefined, "x", 3, [], { version: 2, connections: {} }, {}]) {
      const f = parseMemoConnectionFile(raw);
      expect(f.connections).toEqual({});
      expect(f.dismissed).toEqual({});
      expect(f.log).toEqual([]);
    }
  });

  it("壊れた項目・キーと a/b が合わない項目は捨てる", () => {
    const f = parseMemoConnectionFile({
      version: 1,
      updatedAt: AT,
      connections: {
        "a|b": { a: "a", b: "b", at: "t", note: "ひとこと", via: "list" },
        "c|d": { a: "d", b: "c", at: "t" }, // a < b でない
        "e|f": { a: "e", b: "x", at: "t" }, // キーと合わない
        "g|h": { a: "g", b: "h" }, // at が無い
        "i|j": "x",
        "k|k": { a: "k", b: "k", at: "t" }, // 同じメモどうし
      },
      dismissed: { "a|c": { at: "t" }, "a|d": {}, "a|e": "x" },
      log: [
        { key: "a|b", action: "keep", at: "t", via: "list" },
        { key: "a|b", action: "star", at: "t" },
        { key: 1, action: "keep", at: "t" },
        "x",
      ],
    });
    expect(Object.keys(f.connections)).toEqual(["a|b"]);
    expect(f.connections["a|b"]).toEqual({ a: "a", b: "b", at: "t", note: "ひとこと", via: "list" });
    expect(Object.keys(f.dismissed)).toEqual(["a|c"]);
    expect(f.log).toEqual([{ key: "a|b", action: "keep", at: "t", via: "list" }]);
  });

  it("via が文字列でなければ捨て、空白だけの note は持たない（項目は残す）", () => {
    const f = parseMemoConnectionFile({
      version: 1,
      connections: { "a|b": { a: "a", b: "b", at: "t", via: 3, note: "  " } },
      log: [{ key: "a|b", action: "keep", at: "t", via: {} }],
    });
    expect(f.connections["a|b"]).toEqual({ a: "a", b: "b", at: "t" });
    expect(f.log[0]).toEqual({ key: "a|b", action: "keep", at: "t" });
  });

  it("読み込み時にも上限を超えた履歴は古いものから落とす", () => {
    const f = parseMemoConnectionFile({
      version: 1,
      log: Array.from({ length: MEMO_CONNECTION_LOG_LIMIT + 3 }, (_, i) => ({ key: `k${i}`, action: "keep", at: "t" })),
    });
    expect(f.log).toHaveLength(MEMO_CONNECTION_LOG_LIMIT);
    expect(f.log[0].key).toBe("k3");
  });
});

describe("applyKeep", () => {
  it("残す・外すで connections と log が変わる。向きを逆にしても同じ組", () => {
    let f = createEmptyMemoConnectionFile();
    f = applyKeep(f, "b", "a", true, "t1", "list");
    expect(f.connections["a|b"]).toEqual({ a: "a", b: "b", at: "t1", via: "list" });
    f = applyKeep(f, "a", "b", false, "t2");
    expect(f.connections["a|b"]).toBeUndefined();
    expect(f.log.map((e) => [e.key, e.action])).toEqual([["a|b", "keep"], ["a|b", "remove"]]);
    expect(f.log[0].via).toBe("list");
    expect(f.log[1]).not.toHaveProperty("via");
  });

  it("残した・外した候補の出どころを、組と履歴に残す（読み直しても保つ）", () => {
    let f = applyKeep(createEmptyMemoConnectionFile(), "a", "b", true, "t1", "panel", "ai");
    f = applyDismiss(f, "a", "c", "t2", "panel", "spread");
    f = applyKeep(f, "a", "b", false, "t3", "panel", "ai");
    expect(f.log.map((e) => e.origin)).toEqual(["ai", "spread", undefined]);
    const kept = applyKeep(createEmptyMemoConnectionFile(), "a", "b", true, "t1", undefined, "near");
    expect(kept.connections["a|b"].origin).toBe("near");
    const reread = parseMemoConnectionFile(JSON.parse(JSON.stringify({ ...f, connections: kept.connections })));
    expect(reread.connections["a|b"].origin).toBe("near");
    expect(reread.log.map((e) => e.origin)).toEqual(["ai", "spread", undefined]);
    expect(parseMemoConnectionFile({ ...f, log: [{ key: "a|b", action: "keep", at: "t", origin: "x" }] }).log[0]).not.toHaveProperty("origin");
  });

  it("外すと note も消える（残し直しても戻らない）", () => {
    let f = applyKeep(createEmptyMemoConnectionFile(), "a", "b", true, "t1");
    f = applyNote(f, "a|b", "理由", "t2");
    f = applyKeep(f, "a", "b", false, "t3");
    f = applyKeep(f, "a", "b", true, "t4");
    expect(f.connections["a|b"]).toEqual({ a: "a", b: "b", at: "t4" });
  });

  it("変化が無ければ同じ参照を返し、履歴を増やさない", () => {
    const f = applyKeep(createEmptyMemoConnectionFile(), "a", "b", true, "t1");
    expect(applyKeep(f, "b", "a", true, "t2")).toBe(f);
    const empty = createEmptyMemoConnectionFile();
    expect(applyKeep(empty, "a", "b", false, "t")).toBe(empty);
    expect(applyKeep(empty, "a", "a", true, "t")).toBe(empty);
  });

  it("元のファイルを変えない", () => {
    const f = createEmptyMemoConnectionFile();
    applyKeep(f, "a", "b", true, "t");
    expect(f.connections).toEqual({});
    expect(f.log).toEqual([]);
  });

  it("log は上限を超えたら古いものから落とす", () => {
    const base: MemoConnectionFile = {
      ...createEmptyMemoConnectionFile(),
      log: Array.from({ length: MEMO_CONNECTION_LOG_LIMIT }, (_, i) => ({ key: `k${i}`, action: "keep" as const, at: "t" })),
    };
    const f = applyKeep(base, "a", "b", true, "t");
    expect(f.log).toHaveLength(MEMO_CONNECTION_LOG_LIMIT);
    expect(f.log[0].key).toBe("k1");
    expect(f.log[f.log.length - 1].key).toBe("a|b");
  });
});

describe("applyNote", () => {
  const kept = () => applyKeep(createEmptyMemoConnectionFile(), "a", "b", true, "t1");

  it("残っている組にだけ効く", () => {
    const empty = createEmptyMemoConnectionFile();
    expect(applyNote(empty, "a|b", "x", "t")).toBe(empty);
  });

  it("書く・書き換える・消す。log に note が残る", () => {
    let f = applyNote(kept(), "a|b", "  ひとこと ", "t2");
    expect(f.connections["a|b"].note).toBe("ひとこと");
    f = applyNote(f, "a|b", "別", "t3");
    expect(f.connections["a|b"].note).toBe("別");
    f = applyNote(f, "a|b", "   ", "t4");
    expect(f.connections["a|b"]).not.toHaveProperty("note");
    expect(f.log.map((e) => e.action)).toEqual(["keep", "note", "note", "note"]);
  });

  it("値が同じなら同じ参照を返す（note が無いのに消すのも同じ）", () => {
    const f = applyNote(kept(), "a|b", "x", "t2");
    expect(applyNote(f, "a|b", " x ", "t3")).toBe(f);
    const k = kept();
    expect(applyNote(k, "a|b", "", "t")).toBe(k);
  });
});

describe("applyDismiss", () => {
  it("候補から外した組に足し、log に dismiss を残す。向きは問わない", () => {
    const f = applyDismiss(createEmptyMemoConnectionFile(), "b", "a", "t1", "list");
    expect(f.dismissed["a|b"]).toEqual({ at: "t1" });
    expect(f.log).toEqual([{ key: "a|b", action: "dismiss", at: "t1", via: "list" }]);
  });

  it("すでにあれば同じ参照を返す", () => {
    const f = applyDismiss(createEmptyMemoConnectionFile(), "a", "b", "t1");
    expect(applyDismiss(f, "b", "a", "t2")).toBe(f);
  });

  it("残している組は外せない（同じ参照）", () => {
    const f = applyKeep(createEmptyMemoConnectionFile(), "a", "b", true, "t1");
    expect(applyDismiss(f, "a", "b", "t2")).toBe(f);
    const empty = createEmptyMemoConnectionFile();
    expect(applyDismiss(empty, "a", "a", "t")).toBe(empty);
  });
});

describe("store", () => {
  beforeEach(() => __resetMemoConnectionStoreForTest());

  it("保存先に読み書きが無ければ何もしない", async () => {
    __setMemoConnectionProviderForTest({});
    await expect(setMemoConnectionKept("a", "b", true)).resolves.toBeUndefined();
  });

  it("残す・メモ・外すが保存先に残る", async () => {
    const { provider, state } = fakeProvider();
    __setMemoConnectionProviderForTest(provider);
    await ensureMemoConnectionsLoaded();
    await setMemoConnectionKept("b", "a", true, "list");
    await setMemoConnectionNote("a|b", "ひとこと");
    let file = state.data as MemoConnectionFile;
    expect(file.connections["a|b"]).toMatchObject({ a: "a", b: "b", note: "ひとこと", via: "list" });
    await dismissMemoConnection("c", "d");
    await setMemoConnectionKept("a", "b", false);
    file = state.data as MemoConnectionFile;
    expect(file.connections["a|b"]).toBeUndefined();
    expect(file.dismissed["c|d"]).toBeDefined();
    expect(file.log.map((e) => e.action)).toEqual(["keep", "note", "dismiss", "remove"]);
  });

  it("ensureMemoConnectionsLoaded は複数回呼んでも 1 回だけ読む", async () => {
    const { provider } = fakeProvider({ version: 1, updatedAt: "t", connections: {}, dismissed: {}, log: [] });
    __setMemoConnectionProviderForTest(provider);
    await Promise.all([ensureMemoConnectionsLoaded(), ensureMemoConnectionsLoaded()]);
    await ensureMemoConnectionsLoaded();
    expect(provider.readAppData).toHaveBeenCalledTimes(1);
  });

  it("壊れた JSON は空として読み、画面を落とさない", async () => {
    const { provider, state } = fakeProvider("{broken");
    __setMemoConnectionProviderForTest(provider);
    await expect(ensureMemoConnectionsLoaded()).resolves.toBeUndefined();
    await setMemoConnectionKept("a", "b", true);
    expect((state.data as MemoConnectionFile).connections["a|b"]).toBeDefined();
  });

  it("読み込みが例外のときは、空で上書き保存しない", async () => {
    const existing = { version: 1, updatedAt: "t", connections: { "x|y": { a: "x", b: "y", at: "t" } }, dismissed: {}, log: [] };
    const { provider, state } = fakeProvider(existing);
    state.readError = new Error("読めない");
    __setMemoConnectionProviderForTest(provider);
    await ensureMemoConnectionsLoaded();
    await setMemoConnectionKept("a", "b", true);
    expect(provider.writeAppData).not.toHaveBeenCalled();
    expect(state.data).toEqual(existing);
  });

  it("知らない版の記録は上書きしない", async () => {
    const future = { version: 2, connections: {} };
    const { provider, state } = fakeProvider(future);
    __setMemoConnectionProviderForTest(provider);
    await setMemoConnectionKept("a", "b", true);
    expect(state.data).toEqual(future);
  });

  it("保存に失敗したら画面側の値を元に戻す", async () => {
    const { provider, state } = fakeProvider();
    state.writeError = new Error("書けない");
    __setMemoConnectionProviderForTest(provider);
    await setMemoConnectionKept("a", "b", true);
    // 戻っているので、次の操作の保存先にも残っていない
    state.writeError = null;
    await setMemoConnectionKept("c", "d", true);
    const file = state.data as MemoConnectionFile;
    expect(file.connections["a|b"]).toBeUndefined();
    expect(file.connections["c|d"]).toBeDefined();
  });

  it("連続操作は頼んだ順に書かれる", async () => {
    const { provider, state } = fakeProvider();
    __setMemoConnectionProviderForTest(provider);
    await Promise.all([
      setMemoConnectionKept("a", "b", true),
      setMemoConnectionNote("a|b", "x"),
      setMemoConnectionKept("a", "b", false),
      setMemoConnectionKept("b", "a", true),
    ]);
    const file = state.data as MemoConnectionFile;
    expect(file.connections["a|b"]).toEqual({ a: "a", b: "b", at: expect.any(String) });
    expect(file.log.map((e) => e.action)).toEqual(["keep", "note", "remove", "keep"]);
  });

  it("他の端末が書いたものを消さない（書く前に読み直す）", async () => {
    const { provider, state } = fakeProvider();
    __setMemoConnectionProviderForTest(provider);
    await ensureMemoConnectionsLoaded();
    state.data = {
      version: 1,
      updatedAt: "t",
      connections: { "x|y": { a: "x", b: "y", at: "t" } },
      dismissed: {},
      log: [{ key: "x|y", action: "keep", at: "t" }],
    };
    await setMemoConnectionKept("a", "b", true);
    const file = state.data as MemoConnectionFile;
    expect(file.connections["x|y"]).toBeDefined();
    expect(file.connections["a|b"]).toBeDefined();
    expect(file.log).toHaveLength(2);
  });

  it("読み込み済みの記録があるのに null が返ったら（I/O の一時失敗）、上書きしない", async () => {
    const existing: MemoConnectionFile = {
      version: 1,
      updatedAt: AT,
      connections: { "x|y": { a: "x", b: "y", at: AT } },
      dismissed: {},
      log: [{ key: "x|y", action: "keep", at: AT }],
    };
    const { provider, state } = fakeProvider(existing);
    __setMemoConnectionProviderForTest(provider);
    await ensureMemoConnectionsLoaded();
    const kept = state.data;
    state.data = null; // 保存先は読み込みの失敗を null で返す
    await setMemoConnectionKept("a", "b", true);
    expect(state.writes).toBe(0);
    state.data = kept;
    await setMemoConnectionKept("a", "b", true);
    const file = state.data as MemoConnectionFile;
    expect(file.connections["x|y"]).toBeDefined();
    expect(file.connections["a|b"]).toBeDefined();
  });

  it("まだ記録が無い（null）ときは、最初の 1 件を書ける", async () => {
    const { provider, state } = fakeProvider(null);
    __setMemoConnectionProviderForTest(provider);
    await ensureMemoConnectionsLoaded();
    await dismissMemoConnection("a", "b");
    expect((state.data as MemoConnectionFile).dismissed["a|b"]).toBeDefined();
  });

  it("最初の読み込みが null（失敗）でも、在るファイルを 1 件で上書きしない", async () => {
    const existing: MemoConnectionFile = { version: 1, updatedAt: AT, connections: { "x|y": { a: "x", b: "y", at: AT } }, dismissed: {}, log: [] };
    const { provider, state } = fakeProvider(existing);
    __setMemoConnectionProviderForTest(provider);
    const kept = state.data;
    state.data = null; // 在るのに読めない
    await ensureMemoConnectionsLoaded();
    await setMemoConnectionKept("a", "b", true);
    expect(state.writes).toBe(0);
    state.data = kept;
    await ensureMemoConnectionsLoaded();
    await setMemoConnectionKept("a", "b", true);
    expect((state.data as MemoConnectionFile).connections["x|y"]).toBeDefined();
  });

  it("保存先を切り替えた直後、新しい保存先の最初の 1 件を書ける（前の保存先の記録は持ち込まない）", async () => {
    const first = fakeProvider({ version: 1, updatedAt: "x", connections: { "x|y": { a: "x", b: "y", at: "x" } }, dismissed: {}, log: [] });
    __setMemoConnectionProviderForTest(first.provider);
    await ensureMemoConnectionsLoaded();
    const second = fakeProvider(null);
    __setMemoConnectionProviderForTest(second.provider);
    await ensureMemoConnectionsLoaded();
    await setMemoConnectionKept("a", "b", true);
    expect(Object.keys((second.state.data as MemoConnectionFile).connections)).toEqual(["a|b"]);
    expect(first.state.writes).toBe(0);
  });

  it("読み込みの途中で済んだ書き込みを、古い読み込み結果で戻さない", async () => {
    const { provider, state } = fakeProvider(null);
    let release: (() => void) | null = null;
    let first = true;
    provider.readAppData.mockImplementation(async () => {
      if (first) {
        first = false;
        const snapshot = state.data;
        await new Promise<void>((r) => { release = r; });
        return snapshot; // 書き込み前の古い中身
      }
      return state.data;
    });
    __setMemoConnectionProviderForTest(provider);
    const loading = ensureMemoConnectionsLoaded();
    await setMemoConnectionKept("a", "b", true);
    release!();
    await loading;
    // 画面側の値が消えていない（もう一度同じ操作をしても変化なし = 書き込みが増えない）
    const before = state.writes;
    await setMemoConnectionKept("a", "b", true);
    expect(state.writes).toBe(before);
  });
});
