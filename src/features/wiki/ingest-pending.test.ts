import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_PENDING_ITEMS, buildResumeOfferItem, createIngestPending, excludeRunning, matchesVault } from "./ingest-pending";

const KEY = "graphium-ingest-pending";

function memory() {
  const map = new Map<string, string>();
  const calls = { set: 0 };
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { calls.set++; map.set(k, v); },
    removeItem: (k: string) => void map.delete(k),
    map,
    calls,
  };
}

/** pagehide / storage / visibilitychange を手で起こせる受け口 */
function fakeTarget() {
  const handlers = new Map<string, ((e: unknown) => void)[]>();
  return {
    addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    fire: (type: string, e: unknown = {}) => (handlers.get(type) ?? []).forEach((fn) => fn(e)),
  };
}

const quiet = { target: null } as const;

afterEach(() => vi.restoreAllMocks());

describe("ingest-pending", () => {
  it("両方の仕事が済むまで残り、別の起動からも読める", () => {
    const store = memory();
    const a = createIngestPending(store, quiet);
    a.add("n1", "ノート 1");
    a.add("n2", "ノート 2");
    a.start("n1");
    a.finish("n1", "claims");
    a.flush();
    const b = createIngestPending(store, quiet);
    expect(b.takeForResume().resume).toEqual([
      { id: "n1", title: "ノート 1", done: ["claims"], attempts: 1 },
      { id: "n2", title: "ノート 2", done: [], attempts: 0 },
    ]);
    b.finish("n1", "topics");
    b.finish("n2", "topics");
    b.finish("n2", "topics");
    expect(b.takeForResume().resume.map((i) => i.id)).toEqual(["n2"]);
    b.drop("n2");
    b.flush();
    expect(store.map.size).toBe(0);
  });

  it("始めては落ちる資料は、3 回でやめる。待っていただけの資料は数えない", () => {
    const store = memory();
    for (let i = 0; i < 3; i++) {
      const p = createIngestPending(store, quiet);
      expect(p.takeForResume().givenUp).toEqual([]);
      p.add("bad", "落ちる");
      p.add("waiting", "待つ");
      p.start("bad");
      p.flush();
    }
    const p = createIngestPending(store, quiet);
    const { resume, givenUp } = p.takeForResume();
    expect(resume.map((i) => i.id)).toEqual(["waiting"]);
    expect(givenUp.map((i) => i.id)).toEqual(["bad"]);
    p.flush();
    expect(createIngestPending(store, quiet).takeForResume().givenUp).toEqual([]);
  });

  it("長い資料は、区間が進んでいる限り、何度止まってもやめない", () => {
    const store = memory();
    for (let i = 0; i < 5; i++) {
      const p = createIngestPending(store, quiet);
      expect(p.takeForResume().givenUp).toEqual([]);
      p.add("long", "長い資料");
      p.start("long");
      p.advanced("long");
      p.flush();
    }
    expect(createIngestPending(store, quiet).takeForResume().resume.map((i) => i.id)).toEqual(["long"]);
  });

  it("トピックが先に済んでも、知見が済むまで残る", () => {
    const store = memory();
    const p = createIngestPending(store, quiet);
    p.add("n1", "x");
    p.finish("n1", "topics");
    expect(p.takeForResume().resume).toHaveLength(1);
    p.finish("n1", "claims");
    p.flush();
    expect(store.map.size).toBe(0);
  });

  it("形の合わない控え（回数が負・小数、知らない段）は読まない。vault の欄は無くても通る", () => {
    const store = memory();
    store.setItem(KEY, JSON.stringify([
      { id: "a", title: "a", done: [], attempts: -5 },
      { id: "b", title: "b", done: [], attempts: 0.5 },
      { id: "c", title: "c", done: ["other"], attempts: 0 },
      { id: "d", title: "d", done: ["claims"], attempts: 1 },
      { id: "e", title: "e", done: [], attempts: 0, vault: 3 },
    ]));
    expect(createIngestPending(store, quiet).takeForResume().resume.map((i) => i.id)).toEqual(["d"]);
  });

  it("控えが壊れていても、置き場が無くても落ちない", () => {
    const store = memory();
    store.setItem(KEY, '[{"id":1},null');
    expect(createIngestPending(store, quiet).takeForResume()).toEqual({ resume: [], givenUp: [] });
    const none = createIngestPending(null, quiet);
    none.add("n1", "x");
    none.start("n1");
    expect(none.takeForResume().resume).toEqual([]);
  });
});

describe("ingest-pending（書き込みのまとめ・上限・保管庫）", () => {
  it("N 回の add で setItem は 1 回。flush・pagehide・隠れたときは待たずに書く", () => {
    vi.useFakeTimers();
    const store = memory();
    const target = fakeTarget();
    let hidden = false;
    const p = createIngestPending(store, { target, isHidden: () => hidden });
    for (let i = 0; i < 50; i++) p.add(`n${i}`, "x");
    expect(store.calls.set).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(store.calls.set).toBe(1);
    p.add("late", "x");
    p.flush();
    expect(store.calls.set).toBe(2);
    p.add("a", "x");
    target.fire("pagehide");
    expect(store.calls.set).toBe(3);
    p.add("b", "x");
    target.fire("visibilitychange");
    expect(store.calls.set).toBe(3);
    hidden = true;
    target.fire("visibilitychange");
    expect(store.calls.set).toBe(4);
    vi.useRealTimers();
  });

  it("ほかのタブが書いたら（storage）、メモリを読み直す", () => {
    const store = memory();
    const target = fakeTarget();
    const p = createIngestPending(store, { target });
    p.add("mine", "x");
    p.flush();
    store.map.set(KEY, JSON.stringify([{ id: "other-tab", title: "y", done: [], attempts: 0 }]));
    target.fire("storage", { key: "unrelated" });
    expect(p.list().map((i) => i.id)).toEqual(["mine"]);
    target.fire("storage", { key: KEY });
    expect(p.list().map((i) => i.id)).toEqual(["other-tab"]);
  });

  it("上限を超える追加は控えない（警告は 1 回）。すでにあるものの更新は続く", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = memory();
    store.setItem(KEY, JSON.stringify(Array.from({ length: MAX_PENDING_ITEMS }, (_, i) => ({ id: `n${i}`, title: "x", done: [], attempts: 0 }))));
    const p = createIngestPending(store, quiet);
    p.add("over1", "x");
    p.add("over2", "x");
    expect(p.list()).toHaveLength(MAX_PENDING_ITEMS);
    expect(warn).toHaveBeenCalledTimes(1);
    p.start("n0");
    expect(p.list().find((i) => i.id === "n0")?.attempts).toBe(1);
  });

  it("setItem が投げても落ちず、この起動ではもう書かない", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let attempts = 0;
    const store = { ...memory(), setItem: () => { attempts++; throw new Error("full"); } };
    const p = createIngestPending(store, quiet);
    p.add("n1", "x");
    expect(() => p.flush()).not.toThrow();
    p.add("n2", "x");
    p.flush();
    expect(attempts).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("保管庫: 別の保管庫は対象外で触らず残す。欄の無い古い控えは対象", () => {
    const store = memory();
    const a = createIngestPending(store, { ...quiet, getVault: () => "local:" });
    a.add("mine", "x");
    a.start("mine"); a.start("mine"); a.start("mine");
    a.flush();
    const b = createIngestPending(store, { ...quiet, getVault: () => "drive:me@example.com" });
    b.add("theirs", "x");
    b.flush();
    store.map.set(KEY, JSON.stringify([...JSON.parse(store.map.get(KEY) ?? "[]"), { id: "old", title: "z", done: [], attempts: 0 }]));
    const c = createIngestPending(store, quiet);
    const { resume, givenUp } = c.takeForResume({ vault: "local:" });
    expect(resume.map((i) => i.id)).toEqual(["old"]);
    expect(givenUp.map((i) => i.id)).toEqual(["mine"]);
    expect(c.list().map((i) => i.id).sort()).toEqual(["old", "theirs"]);
    expect(matchesVault({ id: "x", title: "", done: [], attempts: 0 }, "local:")).toBe(true);
    expect(matchesVault({ id: "x", title: "", done: [], attempts: 0, vault: "a" }, "b")).toBe(false);
  });
});

describe("再開の案内", () => {
  const base = { id: "o", message: "2 件残っています", actionLabel: "続ける", aiReady: true, count: 2 };

  it("案内の行は走っている扱いにならない", () => {
    let clicked = 0;
    const item = buildResumeOfferItem({ ...base, onContinue: () => clicked++ });
    expect(item).toMatchObject({ status: "success", keepOpen: true, excludeFromCount: true, noteTitle: "2 件残っています" });
    item?.action?.onClick();
    expect(clicked).toBe(1);
  });

  it("AI が使えないとき・件数が 0 のときは出さない", () => {
    expect(buildResumeOfferItem({ ...base, aiReady: false, onContinue: () => {} })).toBeNull();
    expect(buildResumeOfferItem({ ...base, count: 0, onContinue: () => {} })).toBeNull();
  });

  it("再開の対象から、走っている id を除く", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(excludeRunning(items, new Set(["b"]))).toEqual([{ id: "a" }, { id: "c" }]);
  });
});
