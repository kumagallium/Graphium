import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REACTION_LOG_LIMIT,
  __setReactionProviderForTest,
  applyReaction,
  createEmptyReactionFile,
  ensureReactionsLoaded,
  filterByReactions,
  parseReactionFile,
  reactionTargetForMemo,
  reactionTargetForWiki,
  reactionsAvailable,
  resetReactionsForTest,
  setReaction,
  setReactionsOnCreate,
  type ReactionFile,
} from "./reaction-store";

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
    listAppDataKeys: vi.fn(async () => (state.exists ? ["reactions"] : [])),
  };
  return { provider, state };
}

const AT = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  __setReactionProviderForTest(null);
  vi.restoreAllMocks();
});

describe("parseReactionFile", () => {
  it("null・壊れた形・知らない版は空として読む", () => {
    for (const raw of [null, undefined, "x", 3, [], { version: 2, reactions: {} }, {}]) {
      const f = parseReactionFile(raw);
      expect(f.reactions).toEqual({});
      expect(f.log).toEqual([]);
    }
  });

  it("知らない種類や形の違う項目は捨てる", () => {
    const f = parseReactionFile({
      version: 1,
      updatedAt: AT,
      reactions: {
        "memo:a": { spark: { at: "t" }, star: { at: "t" } },
        "memo:b": { star: { at: "t" } },
        "memo:c": "spark",
        "memo:d": { convinced: {} },
        "memo:e": { convinced: { at: "t" } },
      },
      log: [
        { target: "memo:a", reaction: "spark", on: true, at: "t" },
        { target: "memo:a", reaction: "star", on: true, at: "t" },
        { target: 1, reaction: "spark", on: true, at: "t" },
        { target: "memo:a", reaction: "spark", on: "yes", at: "t" },
        { target: "memo:a", reaction: "spark", on: false, at: "t2" },
        "x",
      ],
    });
    // 知らない種類だけの対象はキーごと落ちる
    expect(Object.keys(f.reactions)).toEqual(["memo:a", "memo:e"]);
    expect(Object.keys(f.reactions["memo:a"])).toEqual(["spark"]);
    expect(f.log).toHaveLength(2);
  });
});

describe("via（どこで付けたか）", () => {
  it("付けた経路を reactions と log に残し、省略時は残さない", () => {
    let f = applyReaction(createEmptyReactionFile(), "memo:a", "spark", true, "t1", "list");
    expect(f.reactions["memo:a"].spark?.via).toBe("list");
    expect(f.log[0].via).toBe("list");
    f = applyReaction(f, "memo:a", "convinced", true, "t2");
    expect(f.reactions["memo:a"].convinced).not.toHaveProperty("via");
    expect(f.log[1]).not.toHaveProperty("via");
  });

  it("読み込みで via が文字列でなければ捨てる（項目は残す）", () => {
    const f = parseReactionFile({
      version: 1,
      reactions: {
        "memo:a": { spark: { at: "t", via: 3 } },
        "memo:b": { convinced: { at: "t", via: "peek" } },
      },
      log: [
        { target: "memo:a", reaction: "spark", on: true, at: "t", via: {} },
        { target: "memo:b", reaction: "convinced", on: true, at: "t", via: "peek" },
      ],
    });
    expect(f.reactions["memo:a"].spark).toEqual({ at: "t" });
    expect(f.reactions["memo:b"].convinced?.via).toBe("peek");
    expect(f.log[0]).toEqual({ target: "memo:a", reaction: "spark", on: true, at: "t" });
    expect(f.log[1].via).toBe("peek");
  });
});

describe("applyReaction", () => {
  it("付ける・外すで reactions と log が変わる", () => {
    let f = createEmptyReactionFile();
    f = applyReaction(f, "memo:a", "spark", true, "t1");
    expect(f.reactions["memo:a"]).toEqual({ spark: { at: "t1" } });
    f = applyReaction(f, "memo:a", "spark", false, "t2");
    expect(f.reactions["memo:a"]).toBeUndefined();
    expect(f.log.map((e) => [e.reaction, e.on])).toEqual([["spark", true], ["spark", false]]);
  });

  it("両方付けられる。片方だけ外しても他方は残る", () => {
    let f = createEmptyReactionFile();
    f = applyReaction(f, "memo:a", "spark", true, "t1");
    f = applyReaction(f, "memo:a", "convinced", true, "t2");
    expect(Object.keys(f.reactions["memo:a"]).sort()).toEqual(["convinced", "spark"]);
    f = applyReaction(f, "memo:a", "spark", false, "t3");
    expect(f.reactions["memo:a"]).toEqual({ convinced: { at: "t2" } });
  });

  it("両方外すと対象のキーが消える", () => {
    let f = createEmptyReactionFile();
    f = applyReaction(f, "memo:a", "spark", true, "t1");
    f = applyReaction(f, "memo:a", "convinced", true, "t2");
    f = applyReaction(f, "memo:a", "spark", false, "t3");
    f = applyReaction(f, "memo:a", "convinced", false, "t4");
    expect("memo:a" in f.reactions).toBe(false);
    expect(f.log).toHaveLength(4);
  });

  it("変化が無ければ同じ参照を返し、履歴を増やさない", () => {
    const f = applyReaction(createEmptyReactionFile(), "memo:a", "spark", true, "t1");
    expect(applyReaction(f, "memo:a", "spark", true, "t2")).toBe(f);
    const empty = createEmptyReactionFile();
    expect(applyReaction(empty, "memo:a", "spark", false, "t")).toBe(empty);
  });

  it("log は上限を超えたら古いものから落とす", () => {
    const base: ReactionFile = {
      ...createEmptyReactionFile(),
      log: Array.from({ length: REACTION_LOG_LIMIT }, (_, i) => ({ target: `memo:${i}`, reaction: "spark" as const, on: true, at: "t" })),
    };
    const f = applyReaction(base, "memo:new", "convinced", true, "t");
    expect(f.log).toHaveLength(REACTION_LOG_LIMIT);
    expect(f.log[0].target).toBe("memo:1");
    expect(f.log[f.log.length - 1].target).toBe("memo:new");
  });

  it("読み込み時にも上限を超えた履歴は古いものから落とす", () => {
    const f = parseReactionFile({
      version: 1,
      reactions: {},
      log: Array.from({ length: REACTION_LOG_LIMIT + 3 }, (_, i) => ({ target: `m:${i}`, reaction: "spark", on: true, at: "t" })),
    });
    expect(f.log).toHaveLength(REACTION_LOG_LIMIT);
    expect(f.log[0].target).toBe("m:3");
  });
});

describe("filterByReactions", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const reactions = {
    "wiki:a": ["spark"],
    "wiki:b": ["convinced"],
    "wiki:d": ["spark", "convinced"],
  } as const;
  const target = (i: { id: string }) => reactionTargetForWiki(i.id);

  it("何も選ばなければ全件", () => {
    expect(filterByReactions(items, target, reactions, [])).toHaveLength(4);
  });
  it("選んだ種類のどれかが付いているものだけ（OR）", () => {
    expect(filterByReactions(items, target, reactions, ["spark"]).map((i) => i.id)).toEqual(["a", "d"]);
    expect(filterByReactions(items, target, reactions, ["convinced"]).map((i) => i.id)).toEqual(["b", "d"]);
    expect(filterByReactions(items, target, reactions, ["spark", "convinced"]).map((i) => i.id)).toEqual(["a", "b", "d"]);
  });
});

describe("store", () => {
  beforeEach(() => resetReactionsForTest());

  it("保存先に読み書きが無ければ付けられない", async () => {
    __setReactionProviderForTest({});
    expect(reactionsAvailable()).toBe(false);
    expect(await setReaction("memo:a", "spark", true)).toBe(false);
  });

  it("付ける・外すが保存先に残る。両方付けて片方だけ外せる", async () => {
    const { provider, state } = fakeProvider();
    __setReactionProviderForTest(provider);
    await ensureReactionsLoaded();
    const t = reactionTargetForMemo("a");
    expect(await setReaction(t, "spark", true)).toBe(true);
    expect(await setReaction(t, "convinced", true)).toBe(true);
    expect(Object.keys((state.data as ReactionFile).reactions["memo:a"]).sort()).toEqual(["convinced", "spark"]);
    await setReaction(t, "spark", false);
    expect(Object.keys((state.data as ReactionFile).reactions["memo:a"])).toEqual(["convinced"]);
    await setReaction(t, "convinced", false);
    expect((state.data as ReactionFile).reactions["memo:a"]).toBeUndefined();
    expect((state.data as ReactionFile).log.map((e) => [e.reaction, e.on])).toEqual([
      ["spark", true],
      ["convinced", true],
      ["spark", false],
      ["convinced", false],
    ]);
  });

  it("ensureReactionsLoaded は複数回呼んでも 1 回だけ読む", async () => {
    const { provider } = fakeProvider({ version: 1, updatedAt: "t", reactions: { "wiki:x": { spark: { at: "t" } } }, log: [] });
    __setReactionProviderForTest(provider);
    await Promise.all([ensureReactionsLoaded(), ensureReactionsLoaded()]);
    await ensureReactionsLoaded();
    expect(provider.readAppData).toHaveBeenCalledTimes(1);
  });

  it("壊れた JSON は空として読み、画面を落とさない", async () => {
    const { provider } = fakeProvider("{broken");
    __setReactionProviderForTest(provider);
    await expect(ensureReactionsLoaded()).resolves.toBeUndefined();
    expect(await setReaction("memo:a", "convinced", true)).toBe(true);
  });

  it("読み込みが例外のときは、空で上書き保存しない", async () => {
    const existing = { version: 1, updatedAt: "t", reactions: { "memo:old": { spark: { at: "t" } } }, log: [] };
    const { provider, state } = fakeProvider(existing);
    state.readError = new Error("読めない");
    __setReactionProviderForTest(provider);
    await ensureReactionsLoaded();
    const ok = await setReaction("memo:a", "convinced", true);
    expect(ok).toBe(false);
    expect(provider.writeAppData).not.toHaveBeenCalled();
    expect(state.data).toEqual(existing);
  });

  it("知らない版の記録は上書きしない", async () => {
    const future = { version: 2, reactions: {} };
    const { provider, state } = fakeProvider(future);
    __setReactionProviderForTest(provider);
    expect(await setReaction("memo:a", "convinced", true)).toBe(false);
    expect(state.data).toEqual(future);
  });

  it("保存に失敗したら画面側の値を元に戻す", async () => {
    const { provider, state } = fakeProvider();
    state.writeError = new Error("書けない");
    __setReactionProviderForTest(provider);
    const ok = await setReaction("memo:a", "spark", true);
    expect(ok).toBe(false);
    // 戻っているので、次の操作の保存先にも残っていない
    state.writeError = null;
    await setReaction("memo:b", "convinced", true);
    expect((state.data as ReactionFile).reactions["memo:a"]).toBeUndefined();
    expect(Object.keys((state.data as ReactionFile).reactions["memo:b"])).toEqual(["convinced"]);
  });

  it("連続操作は頼んだ順に書かれる", async () => {
    const { provider, state } = fakeProvider();
    __setReactionProviderForTest(provider);
    const results = await Promise.all([
      setReaction("memo:a", "spark", true),
      setReaction("memo:a", "convinced", true),
      setReaction("memo:a", "spark", false),
      setReaction("memo:a", "spark", true),
    ]);
    expect(results).toEqual([true, true, true, true]);
    const file = state.data as ReactionFile;
    expect(Object.keys(file.reactions["memo:a"]).sort()).toEqual(["convinced", "spark"]);
    expect(file.log.map((e) => [e.reaction, e.on])).toEqual([
      ["spark", true],
      ["convinced", true],
      ["spark", false],
      ["spark", true],
    ]);
  });

  it("他の端末が書いたリアクションを消さない（書く前に読み直す）", async () => {
    const { provider, state } = fakeProvider();
    __setReactionProviderForTest(provider);
    await ensureReactionsLoaded();
    // 読み込みのあとに、別の端末がリアクションを足した
    state.data = {
      version: 1,
      updatedAt: "t",
      reactions: { "wiki:other": { convinced: { at: "t" } } },
      log: [{ target: "wiki:other", reaction: "convinced", on: true, at: "t" }],
    };
    await setReaction("memo:a", "spark", true);
    const file = state.data as ReactionFile;
    expect(file.reactions["wiki:other"].convinced).toBeDefined();
    expect(file.reactions["memo:a"].spark).toBeDefined();
    expect(file.log).toHaveLength(2);
  });

  it("読み込み済みのリアクションがあるのに null が返ったら（I/O の一時失敗）、上書きしない", async () => {
    const existing: ReactionFile = { version: 1, updatedAt: AT, reactions: { "wiki:a": { spark: { at: AT } } }, log: [{ target: "wiki:a", reaction: "spark", on: true, at: AT }] };
    const { provider, state } = fakeProvider(existing);
    __setReactionProviderForTest(provider);
    await ensureReactionsLoaded();
    // 保存先は読み込みの失敗を null で返す
    const kept = state.data;
    state.data = null;
    expect(await setReaction("memo:b", "convinced", true)).toBe(false);
    expect(state.writes).toBe(0);
    // 読めるようになれば、既存を残したまま足される
    state.data = kept;
    expect(await setReaction("memo:b", "convinced", true)).toBe(true);
    const file = state.data as ReactionFile;
    expect(file.reactions["wiki:a"].spark).toBeDefined();
    expect(file.reactions["memo:b"].convinced).toBeDefined();
  });

  it("まだ記録が無い（null）ときは、最初の 1 件を書ける", async () => {
    const { provider, state } = fakeProvider(null);
    __setReactionProviderForTest(provider);
    await ensureReactionsLoaded();
    expect(await setReaction("memo:a", "spark", true)).toBe(true);
    expect((state.data as ReactionFile).reactions["memo:a"].spark).toBeDefined();
  });

  it("最初の読み込みが null（失敗）でも、在るファイルを 1 件で上書きしない", async () => {
    const existing: ReactionFile = { version: 1, updatedAt: AT, reactions: { "wiki:a": { spark: { at: AT } } }, log: [] };
    const { provider, state } = fakeProvider(existing);
    __setReactionProviderForTest(provider);
    const kept = state.data;
    state.data = null; // 在るのに読めない
    await ensureReactionsLoaded();
    expect(await setReaction("memo:b", "convinced", true)).toBe(false);
    expect(state.writes).toBe(0);
    // 読めるようになったら、次の ensureReactionsLoaded で読み直される
    state.data = kept;
    await ensureReactionsLoaded();
    expect(await setReaction("memo:b", "convinced", true)).toBe(true);
    expect((state.data as ReactionFile).reactions["wiki:a"].spark).toBeDefined();
  });

  it("保存先を切り替えた直後、新しい保存先の最初の 1 件を書ける（前の保存先のリアクションは持ち込まない）", async () => {
    const first = fakeProvider({ version: 1, updatedAt: "x", reactions: { "wiki:a": { spark: { at: "x" } } }, log: [] });
    __setReactionProviderForTest(first.provider);
    await ensureReactionsLoaded();
    const second = fakeProvider(null);
    __setReactionProviderForTest(second.provider);
    await ensureReactionsLoaded();
    expect(await setReaction("memo:b", "convinced", true)).toBe(true);
    const file = second.state.data as ReactionFile;
    expect(Object.keys(file.reactions)).toEqual(["memo:b"]);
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
    __setReactionProviderForTest(provider);
    const loading = ensureReactionsLoaded();
    expect(await setReaction("memo:a", "spark", true)).toBe(true);
    release!();
    await loading;
    // 画面側の値が消えていない（もう一度同じものを付けても変化なし = 書き込みが増えない）
    const before = state.writes;
    expect(await setReaction("memo:a", "spark", true)).toBe(true);
    expect(state.writes).toBe(before);
  });
});

describe("setReactionsOnCreate", () => {
  it("選んだ種類ぶんを、メモの対象に via = create で付ける", async () => {
    const { provider, state } = fakeProvider();
    __setReactionProviderForTest(provider);
    await setReactionsOnCreate("c1", ["convinced", "spark"]);
    const file = parseReactionFile(state.data);
    expect(file.reactions[reactionTargetForMemo("c1")]?.convinced?.via).toBe("create");
    expect(file.reactions[reactionTargetForMemo("c1")]?.spark?.via).toBe("create");
  });

  it("何も選んでいなければ何も書かない", async () => {
    const { provider } = fakeProvider();
    __setReactionProviderForTest(provider);
    await setReactionsOnCreate("c1", []);
    expect(provider.writeAppData).not.toHaveBeenCalled();
  });
});
