// 素材同期の並列読みのテスト（環境は node）
// 実時間の長さでは判定しない。手で解決する Promise（deferred）と偽タイマーで、順序・同時数・中断・時間切れを確かめる。
// 速さの数字だけは BENCH=1 のときに計測する

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { lexicalSearch, type DesiredSource, type SourceLoader } from "./service";

type Deferred = { promise: Promise<void>; resolve: () => void };
const deferred = (): Deferred => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
/** マクロタスクを数回回して、待ち状態の続きを進める */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

const desiredOf = (n: number): DesiredSource[] =>
  Array.from({ length: n }, (_, i) => ({ kind: "asset" as const, sourceId: `a${i}`, fingerprint: "1" }));
const inputOf = (d: DesiredSource) => ({
  kind: "asset" as const,
  sourceId: d.sourceId,
  title: d.sourceId,
  fingerprint: d.fingerprint,
  chunks: [{ chunkId: "c0", text: `本文 ${d.sourceId} 劣化` }],
});
const opts = { kinds: ["asset" as const] };

/** 件ごとに deferred を持つ loader。started は開始順、running は同時に走っている数 */
function gatedLoader() {
  const gates = new Map<string, Deferred>();
  const started: string[] = [];
  const stats = { running: 0, max: 0 };
  const loader: SourceLoader = async (d) => {
    started.push(d.sourceId);
    stats.running++;
    stats.max = Math.max(stats.max, stats.running);
    const g = deferred();
    gates.set(d.sourceId, g);
    await g.promise;
    stats.running--;
    return inputOf(d);
  };
  return { loader, gates, started, stats };
}

beforeEach(async () => {
  (globalThis as any).indexedDB = new IDBFactory();
  lexicalSearch.__resetForTest();
  await lexicalSearch.ensureLoaded("local:speed");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("reconcile の並列読み", () => {
  it("遅い loader が後続の追加を追い越させず、追加は一覧の順になる", async () => {
    const { loader, gates, started } = gatedLoader();
    const p = lexicalSearch.reconcile(desiredOf(4), loader, { ...opts, concurrency: 3 });
    await settle();
    expect(started).toEqual(["a0", "a1", "a2"]);
    // 後ろ 2 件が先に読み終わっても、a0 が終わるまで索引には載らない
    gates.get("a2")!.resolve();
    gates.get("a1")!.resolve();
    await settle();
    expect(lexicalSearch.listSources()).toHaveLength(0);
    gates.get("a0")!.resolve();
    await settle();
    gates.get("a3")!.resolve();
    await p;
    expect(lexicalSearch.listSources().map((s) => s.sourceId)).toEqual(["a0", "a1", "a2", "a3"]);
  });

  it("同時数の上限を超えない", async () => {
    const { loader, gates, stats } = gatedLoader();
    const p = lexicalSearch.reconcile(desiredOf(8), loader, { ...opts, concurrency: 3 });
    for (let i = 0; i < 8; i++) {
      await settle();
      gates.get(`a${i}`)?.resolve();
    }
    await p;
    expect(stats.max).toBe(3);
  });

  it("loader の reject と同期スローは 1 件の失敗として握り、先へ進む", async () => {
    const loader: SourceLoader = (d) => {
      if (d.sourceId === "a1") throw new Error("sync boom");
      if (d.sourceId === "a2") return Promise.reject(new Error("async boom"));
      return Promise.resolve(inputOf(d));
    };
    await lexicalSearch.reconcile(desiredOf(4), loader, { ...opts, concurrency: 3 });
    expect(lexicalSearch.listSources().map((s) => s.sourceId)).toEqual(["a0", "a3"]);
    expect(lexicalSearch.getStatus().lastError).toBe("async boom");
  });

  it("中断したあとは、新しい先読みを始めない", async () => {
    const { loader, gates, started } = gatedLoader();
    const p = lexicalSearch.reconcile(desiredOf(10), loader, { ...opts, concurrency: 3 });
    await settle();
    expect(started).toHaveLength(3);
    lexicalSearch.cancelReconcile();
    for (const g of gates.values()) g.resolve();
    await p;
    await settle();
    expect(started).toHaveLength(3);
  });

  it("中断しても、載せた分は索引に残り、保存すれば次回に残る", async () => {
    const { loader, gates } = gatedLoader();
    const p = lexicalSearch.reconcile(desiredOf(6), loader, { ...opts, concurrency: 2 });
    await settle();
    gates.get("a0")!.resolve();
    await settle();
    gates.get("a1")!.resolve();
    await settle();
    lexicalSearch.cancelReconcile();
    for (const g of gates.values()) g.resolve();
    await p;
    const n = lexicalSearch.listSources().length;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(n).toBeLessThan(6);
    await lexicalSearch.flush();
    lexicalSearch.__resetForTest();
    await lexicalSearch.ensureLoaded("local:speed");
    expect(lexicalSearch.getStatus().sources).toBe(n);
  });

  it("重さの合計が上限を超えるときは同時に読まず、1 件で超えるものは単独で通す", async () => {
    const { loader, gates, stats } = gatedLoader();
    const weights: Record<string, number> = { a0: 30, a1: 30, a2: 100, a3: 10, a4: 10 };
    const p = lexicalSearch.reconcile(desiredOf(5), loader, {
      ...opts,
      concurrency: 3,
      maxWeight: 48,
      weightOf: (d) => weights[d.sourceId],
    });
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) {
      await settle();
      seen.push(stats.running);
      gates.get(`a${i}`)?.resolve();
    }
    await p;
    // a0(30) の間は a1(30) が入れない → 1。a2(100) は単独。a3 と a4（10+10）は同時に読める
    expect(seen.slice(0, 3)).toEqual([1, 1, 1]);
    expect(stats.max).toBe(2);
    expect(lexicalSearch.listSources()).toHaveLength(5);
  });

  it("中断した古い reconcile の loader が走っている間は、新しい側がレーンの上限を超えて始めない", async () => {
    const a = gatedLoader();
    const first = lexicalSearch.reconcile(desiredOf(4), a.loader, { ...opts, concurrency: 2 });
    await settle();
    expect(a.started).toEqual(["a0", "a1"]);
    // 新しい reconcile が始まると古い方は打ち切られる。古い loader は走ったまま
    const b = gatedLoader();
    const second = lexicalSearch.reconcile(desiredOf(4), b.loader, { ...opts, concurrency: 2 });
    await settle();
    expect(b.started).toEqual([]);
    a.gates.get("a0")!.resolve();
    await settle();
    expect(b.started).toEqual(["a0"]);
    a.gates.get("a1")!.resolve();
    await first;
    await settle();
    for (let i = 0; i < 4; i++) {
      b.gates.get(`a${i}`)?.resolve();
      await settle();
    }
    await second;
    expect(b.stats.max).toBeLessThanOrEqual(2);
  });

  it("時間切れの loader は失敗扱いにして先へ進む", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const loader: SourceLoader = (d) => (d.sourceId === "a0" ? new Promise(() => {}) : Promise.resolve(inputOf(d)));
    const p = lexicalSearch.reconcile(desiredOf(3), loader, { ...opts, concurrency: 1, loaderTimeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(10);
    await p;
    expect(lexicalSearch.listSources().map((s) => s.sourceId)).toEqual(["a1", "a2"]);
    expect(lexicalSearch.getStatus().lastError).toContain("timeout");
  });

  it.skipIf(!process.env.BENCH)("[BENCH] 300 件・1 件 5 ms の読み: 変更前の設定と変更後の所要時間", async () => {
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const loader: SourceLoader = async (d) => {
      await sleep(5);
      return inputOf(d);
    };
    const t0 = Date.now();
    await lexicalSearch.reconcile(desiredOf(10), loader, { ...opts, delayMs: 300 });
    const oldEstimate = ((Date.now() - t0) / 10) * 300;
    lexicalSearch.__resetForTest();
    await lexicalSearch.ensureLoaded("local:bench");
    const t1 = Date.now();
    await lexicalSearch.reconcile(desiredOf(300), loader, { ...opts, yieldBudgetMs: 16, concurrency: 3 });
    console.log(`[測定] 変更前 約 ${Math.round(oldEstimate)} ms（10 件から外挿） / 変更後 ${Date.now() - t1} ms`);
  }, 60_000);
});
