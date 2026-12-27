// 取り込み中の索引まとめ書き（beginMediaIndexBatch / endMediaIndexBatch）のテスト。
// 偽のストレージは保存時に実際に JSON.stringify し、読み込みで JSON.parse する
// （実機のコストを再現するため）

import { appendFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  addMediaEntry,
  removeMediaEntry,
  beginMediaIndexBatch,
  endMediaIndexBatch,
  BATCH_FLUSH_MAX_PENDING,
  BATCH_FLUSH_INTERVAL_MS,
  clearMediaIndexCache,
  createEmptyIndex,
  getLatestMediaIndex,
  getMediaIndexBatchDepth,
  flushPendingMediaIndex,
  normalizeMediaIndex,
  readMediaIndex,
  saveMediaIndex,
  type MediaIndex,
  type MediaIndexEntry,
} from "./media-index";
import { findSameAsset } from "./dedupe";
import { getActiveProvider } from "../../lib/storage/registry";
import { runIntake } from "../intake/run-intake";

vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: vi.fn(),
  mediaUrlForActiveProvider: vi.fn((fileId: string) => `file-media://${fileId}`),
}));

function makeEntry(i: number): MediaIndexEntry {
  return {
    fileId: `f${i}`,
    name: `file-${i}.png`,
    type: "image",
    mimeType: "image/png",
    url: `file-media://f${i}`,
    thumbnailUrl: `file-media://f${i}`,
    uploadedAt: "2026-01-01T00:00:00.000Z",
    usedIn: [],
    contentHash: `hash-${i}`,
  };
}

function baseIndex(n: number): MediaIndex {
  let idx = createEmptyIndex();
  const media: MediaIndexEntry[] = [];
  for (let i = 0; i < n; i++) media.push(makeEntry(i));
  idx = { ...idx, media };
  return idx;
}

/** 保存時に実際に stringify し、読み込みで parse する偽ストレージ */
function installFakeStorage(initial: MediaIndex) {
  let stored = JSON.stringify(initial);
  const stats = { writes: 0, reads: 0 };
  /** 書き込みの失敗・遅さを差し込む */
  const control = { failWrites: 0, writeDelayMs: 0, inFlight: 0, maxInFlight: 0 };
  vi.mocked(getActiveProvider).mockReturnValue({
    readAppData: vi.fn(async () => {
      stats.reads += 1;
      return JSON.parse(stored);
    }),
    writeAppData: vi.fn(async (_k: string, v: unknown) => {
      control.inFlight += 1;
      control.maxInFlight = Math.max(control.maxInFlight, control.inFlight);
      try {
        if (control.writeDelayMs > 0) await new Promise((r) => setTimeout(r, control.writeDelayMs));
        if (control.failWrites > 0) {
          control.failWrites -= 1;
          throw new Error("write failed");
        }
        stats.writes += 1;
        stored = JSON.stringify(v);
      } finally {
        control.inFlight -= 1;
      }
    }),
  } as never);
  /** 他の書き手（sidecar・別ウィンドウ）が直接ディスクへ行を足す */
  const otherWriterAdds = (entry: MediaIndexEntry) => {
    const cur = JSON.parse(stored) as MediaIndex;
    stored = JSON.stringify({ ...cur, media: [...cur.media, entry] });
  };
  const otherWriter = (change: (media: MediaIndexEntry[]) => MediaIndexEntry[]) => {
    const cur = JSON.parse(stored) as MediaIndex;
    stored = JSON.stringify({ ...cur, media: change(cur.media) });
  };
  const corrupt = (text: string) => {
    stored = text;
  };
  const storedIds = () => new Set((JSON.parse(stored) as MediaIndex).media.map((m) => m.fileId));
  return { stats, control, otherWriterAdds, otherWriter, corrupt, stored: () => JSON.parse(stored) as MediaIndex, storedIds, storedCount: () => (JSON.parse(stored) as MediaIndex).media.length };
}

/** 1 件の登録（アップロード経路: メモリを土台に足して保存）の模擬 */
async function addOne(i: number, mode: "save-only" | "read-save") {
  // save-only は実機のアップロード経路（メモリの ref を土台にし、ディスクは読まない）、
  // read-save は readMediaIndex を土台にする経路（OCR 書き戻し等）
  const current =
    mode === "save-only"
      ? (getLatestMediaIndex() ?? createEmptyIndex())
      : ((await readMediaIndex()) ?? createEmptyIndex());
  const updated = addMediaEntry(current, makeEntry(100000 + i));
  await saveMediaIndex({ ...updated, updatedAt: new Date(Date.now() + i).toISOString() }, { deferrable: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearMediaIndexCache();
});
afterEach(() => {
  vi.useRealTimers();
  // 各テストは begin と end を釣り合わせて終える（漏れを隠さず、深さで検査する）
  expect(getMediaIndexBatchDepth()).toBe(0);
});

describe("索引のまとめ書き", () => {
  it("まとめ書きなしでは 1 件ごとに保存する（従来どおり）", async () => {
    const fake = installFakeStorage(baseIndex(10));
    await readMediaIndex();
    for (let i = 0; i < 30; i++) await addOne(i, "save-only");
    expect(fake.stats.writes).toBe(30);
  });

  it("500 件で保存は 50 件ごと + 最後の 1 回以下に収まる", async () => {
    const fake = installFakeStorage(baseIndex(100));
    await readMediaIndex();
    beginMediaIndexBatch();
    for (let i = 0; i < 500; i++) await addOne(i, "read-save");
    await endMediaIndexBatch();
    expect(fake.stats.writes).toBeLessThanOrEqual(Math.ceil(500 / BATCH_FLUSH_MAX_PENDING) + 1);
    expect(fake.storedCount()).toBe(600);
  });

  it("実行中のファイル読みは、書き込み 1 回につき 1 回だけ（1 件ごとには読まない）", async () => {
    const fake = installFakeStorage(baseIndex(10));
    await readMediaIndex();
    const readsBefore = fake.stats.reads;
    beginMediaIndexBatch();
    for (let i = 0; i < 20; i++) await addOne(i, "read-save");
    await endMediaIndexBatch();
    expect(fake.stats.reads - readsBefore).toBeLessThanOrEqual(fake.stats.writes);
  });

  it("終わりに必ず保存される（件数・時間の条件に達していなくても）", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    await addOne(2, "read-save");
    expect(fake.stats.writes).toBe(0);
    await endMediaIndexBatch();
    expect(fake.stats.writes).toBe(1);
    expect(fake.storedCount()).toBe(7);
  });

  it("前回の保存から 2 秒たつと書く", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    expect(fake.stats.writes).toBe(0);
    vi.setSystemTime(Date.now() + BATCH_FLUSH_INTERVAL_MS + 1);
    await addOne(2, "read-save");
    expect(fake.stats.writes).toBe(1);
    await endMediaIndexBatch();
  });

  it("実行中の重複照合は、まだ書いていない分を見る", async () => {
    installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(7, "read-save");
    const idx = await readMediaIndex();
    expect(findSameAsset(idx, "hash-100007")?.fileId).toBe("f100007");
    await endMediaIndexBatch();
  });

  it("途中で他の書き手が足した行は、終了後の索引に残る", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    fake.otherWriterAdds(makeEntry(555));
    await addOne(2, "read-save");
    await endMediaIndexBatch();
    expect(fake.storedIds().has("f555")).toBe(true);
    expect(fake.storedIds().has("f100001")).toBe(true);
    expect(fake.storedIds().has("f100002")).toBe(true);
    // メモリ側にも合流している
    expect((await readMediaIndex())?.media.some((m) => m.fileId === "f555")).toBe(true);
  });

  it("途中で自分が消した行は、ディスクに残っていても復活しない", async () => {
    const fake = installFakeStorage(baseIndex(5));
    const base = (await readMediaIndex())!;
    beginMediaIndexBatch();
    await saveMediaIndex(
      {
        ...base,
        updatedAt: new Date(Date.now() + 10).toISOString(),
        media: base.media.filter((m) => m.fileId !== "f2"),
      },
      { deferrable: true },
    );
    await endMediaIndexBatch();
    expect(fake.storedIds().has("f2")).toBe(false);
    expect(fake.storedCount()).toBe(4);
  });

  it("未保存の変更があれば、保存の呼び出しが無くても 2 秒後に 1 回書く", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    await addOne(2, "read-save"); // タイマーは多重に張られない
    expect(fake.stats.writes).toBe(0);
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_INTERVAL_MS + 10);
    expect(fake.stats.writes).toBe(1);
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_INTERVAL_MS * 3);
    expect(fake.stats.writes).toBe(1); // 変更が無ければ書かない
    await endMediaIndexBatch();
    expect(fake.stats.writes).toBe(1); // 書き残しが無ければ終了時も書かない
  });

  it("終了でタイマーは解除される", async () => {
    vi.useFakeTimers();
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    await endMediaIndexBatch();
    const w = fake.stats.writes;
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_INTERVAL_MS * 3);
    expect(fake.stats.writes).toBe(w);
  });

  it("まとめ書き中の正規化は、従来の全件正規化と同じ結果になる", async () => {
    installFakeStorage(baseIndex(3));
    const dirty = baseIndex(3);
    dirty.media[1] = {
      ...dirty.media[1],
      urlMeta: { faviconUrl: "https://www.google.com/s2/favicons?domain=example.com&sz=64", previewImage: "https://x.example/p.png" },
    } as MediaIndexEntry;
    const expected = normalizeMediaIndex(dirty);
    beginMediaIndexBatch();
    await saveMediaIndex(dirty, { deferrable: true });
    await saveMediaIndex(dirty, { deferrable: true }); // 2 回目は覚えた行を使い回す
    expect(await readMediaIndex()).toEqual(expected);
    await endMediaIndexBatch();
  });

  it("終了時のフラッシュ: 書き残しがあれば書き、無ければ何もしない", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    await flushPendingMediaIndex();
    expect(fake.stats.writes).toBe(0);
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    expect(fake.stats.writes).toBe(0);
    await flushPendingMediaIndex(); // pagehide / app-close-requested から呼ばれる
    expect(fake.stats.writes).toBe(1);
    expect(fake.storedIds().has("f100001")).toBe(true);
    await endMediaIndexBatch();
    expect(fake.stats.writes).toBe(1);
  });

  it("取り込み以外の保存（URL ブックマークなど）は、まとめ書き中でも返る時点で書かれ、未保存分もまとめて書く", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save"); // 取り込みの保存（遅らせる）
    expect(fake.stats.writes).toBe(0);
    const base = (await readMediaIndex())!;
    const url = { ...makeEntry(9), type: "url" as const, fileId: "url1" };
    await saveMediaIndex({ ...base, updatedAt: new Date(Date.now() + 5).toISOString(), media: [...base.media, url] });
    expect(fake.storedIds().has("url1")).toBe(true);
    expect(fake.storedIds().has("f100001")).toBe(true);
    await endMediaIndexBatch();
  });

  it("書き込みに失敗したら未保存のまま残り、次のタイマーで書き直す", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    fake.control.failWrites = 1;
    vi.setSystemTime(Date.now() + BATCH_FLUSH_INTERVAL_MS + 1);
    await expect(addOne(2, "read-save")).rejects.toThrow("write failed");
    expect(fake.stats.writes).toBe(0);
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_INTERVAL_MS + 10);
    expect(fake.stats.writes).toBe(1);
    expect(fake.storedIds().has("f100001")).toBe(true);
    await endMediaIndexBatch();
  });

  it("終了時の書き込みが失敗しても、まとめ書きを抜けたあとの最初の保存で全体が書かれる", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    fake.control.failWrites = 1;
    await expect(endMediaIndexBatch()).rejects.toThrow("write failed");
    expect(getMediaIndexBatchDepth()).toBe(0);
    expect(fake.storedIds().has("f100001")).toBe(false);
    // まとめ書きの外の保存（遅らせない）が、全体を書く
    const base = (await readMediaIndex())!;
    await saveMediaIndex({ ...base, updatedAt: new Date(Date.now() + 5).toISOString() });
    expect(fake.storedIds().has("f100001")).toBe(true);
    await flushPendingMediaIndex(); // 印は消えているので何もしない
    expect(fake.stats.writes).toBe(1);
  });

  it("フラッシュを重ねない（遅い書き込み）。走っている間の要求は終わったあとに 1 回だけ", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    fake.control.writeDelayMs = 1000;
    beginMediaIndexBatch();
    const base = (await readMediaIndex())!;
    const immediate = (n: number) =>
      saveMediaIndex({ ...base, updatedAt: new Date(Date.now() + n).toISOString(), media: [...base.media, makeEntry(200 + n)] });
    const p1 = immediate(1);
    const p2 = immediate(2);
    const p3 = immediate(3);
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all([p1, p2, p3]);
    expect(fake.control.maxInFlight).toBe(1);
    expect(fake.stats.writes).toBe(2); // 最初の 1 回 + 重なった要求の 1 回
    await endMediaIndexBatch();
  });

  it("合流した行を自分が消したら、その後は復活させない", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    fake.otherWriterAdds(makeEntry(555));
    await flushPendingMediaIndex(); // f555 が合流する
    expect((await readMediaIndex())?.media.some((m) => m.fileId === "f555")).toBe(true);
    // 削除の既存ヘルパで消す（まとめ書きに明示的に伝わる）
    const cur = (await readMediaIndex())!;
    await saveMediaIndex(removeMediaEntry(cur, "f555"), { deferrable: true });
    await endMediaIndexBatch();
    expect(fake.storedIds().has("f555")).toBe(false);
  });

  it("clearMediaIndexCache でまとめ書きの状態も初期化され、その後の end は深さを負にしない", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    clearMediaIndexCache();
    expect(getMediaIndexBatchDepth()).toBe(0);
    await endMediaIndexBatch();
    expect(getMediaIndexBatchDepth()).toBe(0);
    expect(fake.stats.writes).toBe(0);
    await flushPendingMediaIndex();
    expect(fake.stats.writes).toBe(0);
  });

  it("入れ子でも最後の end で 1 回書く", async () => {
    const fake = installFakeStorage(baseIndex(5));
    await readMediaIndex();
    beginMediaIndexBatch();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    await endMediaIndexBatch();
    expect(fake.stats.writes).toBe(0);
    await endMediaIndexBatch();
    expect(fake.stats.writes).toBe(1);
  });
});

describe("runIntake の前後で索引を閉じる", () => {
  const file = (name: string) => ({
    name,
    path: name,
    size: 1,
    getFile: async () => new File(["x"], name, { type: "image/png" }),
  });

  it("全件失敗しても end は 1 回呼ばれ、afterRun より前に呼ばれる", async () => {
    const order: string[] = [];
    await runIntake(
      [file("a.png"), file("b.png")] as never,
      {
        importMarkdown: vi.fn(),
        uploadAsset: async () => {
          throw new Error("boom");
        },
        beginBatch: () => order.push("begin"),
        endBatch: () => void order.push("end"),
        afterRun: () => void order.push("after"),
      } as never,
      () => {},
    );
    expect(order).toEqual(["begin", "end", "after"]);
  });

  it("afterRun が無くても例外で抜けても end が呼ばれる", async () => {
    const end = vi.fn();
    await expect(
      runIntake(
        [file("a.png")] as never,
        {
          importMarkdown: vi.fn(),
          uploadAsset: async () => ({}),
          beginBatch: () => {},
          endBatch: end,
          freeBytes: async () => {
            throw new Error("x");
          },
          // onProgress が投げると runIntake 全体が例外になる
        } as never,
        () => {
          throw new Error("progress boom");
        },
      ),
    ).rejects.toThrow();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("endBatch が失敗しても取り込みの結果は返る", async () => {
    const out = await runIntake(
      [file("a.png")] as never,
      {
        importMarkdown: vi.fn(),
        uploadAsset: async () => ({ fileId: "x" }),
        beginBatch: () => {},
        endBatch: async () => {
          throw new Error("disk full");
        },
      } as never,
      () => {},
    );
    expect(out.materials).toBe(1);
  });
});

// 計測（BENCH=1 のときだけ）: 20,000 件ある索引に 500 件を足す
describe.skipIf(!process.env.BENCH)("計測", () => {
  for (const mode of ["save-only", "read-save"] as const) {
    it(`変更前 vs 変更後（${mode}）`, async () => {
      const results: Record<string, { writes: number; reads: number; ms: number }> = {};
      for (const batched of [false, true]) {
        clearMediaIndexCache();
        const fake = installFakeStorage(baseIndex(20000));
        await readMediaIndex();
        fake.stats.writes = 0;
        fake.stats.reads = 0;
        const t0 = performance.now();
        if (batched) beginMediaIndexBatch();
        for (let i = 0; i < 500; i++) await addOne(i, mode);
        if (batched) await endMediaIndexBatch();
        results[batched ? "after" : "before"] = {
          writes: fake.stats.writes,
          reads: fake.stats.reads,
          ms: Math.round(performance.now() - t0),
        };
      }
      // console は setup で握られるので、結果はファイルへ書く（BENCH_OUT）
      appendFileSync(process.env.BENCH_OUT ?? "/dev/stderr", `[bench ${mode}] ${JSON.stringify(results)}\n`);
    }, 600_000);
  }
});

// 別の書き手（別ウィンドウ・別の端末）の変更を、まとめ書きの古い内容で戻さない
describe("まとめ書き中の別の書き手", () => {
  const rows = (fake: ReturnType<typeof installFakeStorage>) => new Map(fake.stored().media.map((m) => [m.fileId, m]));
  const cases: [string, (media: MediaIndexEntry[]) => MediaIndexEntry[], (r: Map<string, MediaIndexEntry>) => void][] = [
    [
      "既存の行に deletedAt を付ける",
      (media) => media.map((m) => (m.fileId === "f2" ? { ...m, deletedAt: "2026-02-02T00:00:00.000Z" } : m)),
      (r) => expect(r.get("f2")?.deletedAt).toBe("2026-02-02T00:00:00.000Z"),
    ],
    ["行を足す", (media) => [...media, makeEntry(555)], (r) => expect(r.has("f555")).toBe(true)],
    ["行を消す", (media) => media.filter((m) => m.fileId !== "f3"), (r) => expect(r.has("f3")).toBe(false)],
  ];

  for (const [title, change, check] of cases) {
    it(`${title}: 両方の変更が残る`, async () => {
      const fake = installFakeStorage(baseIndex(5));
      const stale = (await readMediaIndex())!;
      beginMediaIndexBatch();
      await addOne(1, "read-save");
      fake.otherWriter(change);
      await addOne(2, "read-save");
      // 古い土台（描画側の控え）を元にした保存でも、触っていない行は戻さない
      const current = (await readMediaIndex())!;
      const added = current.media.filter((m) => m.fileId.startsWith("f100"));
      await saveMediaIndex(
        { ...stale, updatedAt: new Date(Date.now() + 20).toISOString(), media: [...stale.media, ...added] },
        { deferrable: true },
      );
      await endMediaIndexBatch();
      check(rows(fake));
      expect(rows(fake).has("f100001")).toBe(true);
      expect(rows(fake).has("f100002")).toBe(true);
    });
  }

  it("書いたあとに別の書き手が変えた自分の行は、次の書き込みで戻さない", async () => {
    const fake = installFakeStorage(baseIndex(2));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    await flushPendingMediaIndex();
    fake.otherWriter((media) => media.map((m) => (m.fileId === "f100001" ? { ...m, name: "other.png" } : m)));
    await addOne(2, "read-save");
    await endMediaIndexBatch();
    expect(rows(fake).get("f100001")?.name).toBe("other.png");
  });

  it("自分が書き換えた行は、自分の内容が残る", async () => {
    const fake = installFakeStorage(baseIndex(3));
    const base = (await readMediaIndex())!;
    beginMediaIndexBatch();
    await saveMediaIndex(
      { ...base, updatedAt: new Date(Date.now() + 1).toISOString(), media: base.media.map((m) => (m.fileId === "f1" ? { ...m, name: "mine.png" } : m)) },
      { deferrable: true },
    );
    fake.otherWriter((media) => [...media, makeEntry(555)]);
    await endMediaIndexBatch();
    expect(rows(fake).get("f1")?.name).toBe("mine.png");
    expect(rows(fake).has("f555")).toBe(true);
  });

  it("行の並びが無い形のファイルは土台にせず、メモリの内容を書く", async () => {
    const fake = installFakeStorage(baseIndex(3));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    fake.corrupt("{}");
    await endMediaIndexBatch();
    expect(fake.storedCount()).toBe(4);
  });
});

describe("まとめ書き中の書き戻し", () => {
  it("取り込みで足した行は、書けたあとに古い全体で書き戻されても残る", async () => {
    const fake = installFakeStorage(baseIndex(3));
    await readMediaIndex();
    beginMediaIndexBatch();
    await addOne(1, "read-save");
    await flushPendingMediaIndex();
    fake.otherWriter((media) => media.filter((m) => m.fileId !== "f100001"));
    await addOne(2, "read-save");
    await endMediaIndexBatch();
    expect(fake.storedIds().has("f100001")).toBe(true);
    expect(fake.storedIds().has("f100002")).toBe(true);
    expect(fake.storedCount()).toBe(5);
  });
});
