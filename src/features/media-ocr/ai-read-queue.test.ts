// AI に読ませる待ち行列: 1 枚ずつ順に読む・同じ画像を二重に積まない・失敗が続いたら止める
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./ai-read", () => ({ readMaterialWithAi: vi.fn() }));
vi.mock("../../lib/background-work", () => ({ holdBackgroundWork: () => () => {} }));

import { AiReadExcludedError } from "./ai-read-errors";
import {
  AI_READ_MAX_CONSECUTIVE_FAILURES,
  AI_READ_PAUSE_MS,
  cancelAiReads,
  lastAiReadError,
  pendingAiReads,
  enqueueAiRead as rawEnqueue,
  getAiReadQueueState,
  resetAiReadQueueForTest,
} from "./ai-read-queue";

const lang = () => "ja" as const;
const env = { allowed: true, now: 1_000 };
type Read = (t: { fileId: string }) => Promise<{ text: string; model: string } | null>;
const enqueueAiRead = (targets: { fileId: string }[], _l: unknown, read: Read, source: "user" | "auto" = "user") =>
  rawEnqueue(targets, lang, source, { read: read as never, autoAllowed: () => env.allowed, now: () => env.now });
const idle = () => vi.waitFor(() => expect(getAiReadQueueState().running).toBe(0));

beforeEach(() => {
  resetAiReadQueueForTest();
  env.allowed = true;
  env.now = 1_000;
});

describe("enqueueAiRead", () => {
  it("積んだ順に 1 枚ずつ読む（同時に 2 枚読まない）", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const order: string[] = [];
    const read = vi.fn(async (t: { fileId: string }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      order.push(t.fileId);
      inFlight -= 1;
      return { text: "x", model: "m" };
    });
    enqueueAiRead([{ fileId: "a" }, { fileId: "b" }], lang, read);
    enqueueAiRead([{ fileId: "c" }], lang, read);
    await idle();
    expect(order).toEqual(["a", "b", "c"]);
    expect(maxInFlight).toBe(1);
    expect(getAiReadQueueState()).toMatchObject({ done: 3, failed: 0, aborted: false });
  });

  it("待っている画像は二重に積まない", async () => {
    const read = vi.fn(async () => ({ text: "x", model: "m" }));
    enqueueAiRead([{ fileId: "a" }, { fileId: "a" }], lang, read);
    enqueueAiRead([{ fileId: "a" }], lang, read);
    await idle();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("「参照しない」の素材は、失敗に数えずに飛ばし、続いても止めない", async () => {
    const read = vi.fn(async (t: { fileId: string }) => {
      if (t.fileId !== "ok") throw new AiReadExcludedError();
      return { text: "x", model: "m" };
    });
    const many = Array.from({ length: AI_READ_MAX_CONSECUTIVE_FAILURES + 1 }, (_, i) => ({ fileId: `x${i}` }));
    enqueueAiRead([...many, { fileId: "ok" }], lang, read);
    await idle();
    expect(getAiReadQueueState()).toMatchObject({ done: 1, failed: 0, aborted: false });
  });

  it("失敗しても次へ進み、失敗に数える", async () => {
    const read = vi.fn(async (t: { fileId: string }) => {
      if (t.fileId === "bad") throw new Error("boom");
      return { text: "x", model: "m" };
    });
    enqueueAiRead([{ fileId: "bad" }, { fileId: "ok" }], lang, read);
    await idle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(getAiReadQueueState()).toMatchObject({ done: 1, failed: 1, aborted: false });
  });

  it("失敗が続いたら、残りを読まずに止める", async () => {
    const read = vi.fn(async () => {
      throw new Error("down");
    });
    const many = Array.from({ length: AI_READ_MAX_CONSECUTIVE_FAILURES + 5 }, (_, i) => ({ fileId: `f${i}` }));
    enqueueAiRead(many, lang, read);
    await vi.waitFor(() => expect(getAiReadQueueState().aborted).toBe(true));
    expect(read).toHaveBeenCalledTimes(AI_READ_MAX_CONSECUTIVE_FAILURES);
    expect(getAiReadQueueState().running).toBe(0);
  });

  it("失敗が続いて止めたあとは、しばらく auto の分を受け付けない（押した分は受け付ける）", async () => {
    const down = vi.fn(async () => {
      throw new Error("down");
    });
    enqueueAiRead([{ fileId: "a" }, { fileId: "b" }, { fileId: "c" }], lang, down, "auto");
    await vi.waitFor(() => expect(getAiReadQueueState().aborted).toBe(true));
    const read = vi.fn(async () => ({ text: "x", model: "m" }));
    enqueueAiRead([{ fileId: "d" }], lang, read, "auto");
    expect(read).not.toHaveBeenCalled();
    env.now += AI_READ_PAUSE_MS + 1;
    enqueueAiRead([{ fileId: "e" }], lang, read, "auto");
    await idle();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("失敗の数は待ち行列が空になっても持ち越す（1 枚ずつ来る auto でも 3 枚で止まる）", async () => {
    const down = vi.fn(async () => {
      throw new Error("down");
    });
    for (const id of ["a", "b", "c", "d", "e"]) {
      enqueueAiRead([{ fileId: id }], lang, down, "auto");
      await idle();
    }
    expect(down).toHaveBeenCalledTimes(AI_READ_MAX_CONSECUTIVE_FAILURES);
  });

  it("待っている間に設定をオフにした auto の分は送らない", async () => {
    let releaseFirst = () => {};
    const read = vi.fn(async (t: { fileId: string }) => {
      if (t.fileId === "a") await new Promise<void>((r) => (releaseFirst = r));
      return { text: "x", model: "m" };
    });
    enqueueAiRead([{ fileId: "a" }, { fileId: "b" }, { fileId: "c" }], lang, read, "auto");
    env.allowed = false;
    releaseFirst();
    await idle();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("auto で待っている画像を利用者が押したら、設定をオフにしても読む", async () => {
    let releaseFirst = () => {};
    const read = vi.fn(async (t: { fileId: string }) => {
      if (t.fileId === "a") await new Promise<void>((r) => (releaseFirst = r));
      return { text: "x", model: "m" };
    });
    enqueueAiRead([{ fileId: "a" }, { fileId: "b" }, { fileId: "c" }], lang, read, "auto");
    enqueueAiRead([{ fileId: "b" }], lang, read, "user");
    env.allowed = false;
    releaseFirst();
    await idle();
    expect(read.mock.calls.map((c) => c[0].fileId)).toEqual(["a", "b"]);
  });

  it("auto で一度送った画像は、もう auto では送らない（押せば読める）", async () => {
    const read = vi.fn(async () => null);
    enqueueAiRead([{ fileId: "a" }], lang, read, "auto");
    await idle();
    enqueueAiRead([{ fileId: "a" }], lang, read, "auto");
    await idle();
    expect(read).toHaveBeenCalledTimes(1);
    enqueueAiRead([{ fileId: "a" }], lang, read, "user");
    await idle();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("綴じた PDF のページ", () => {
  const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ fileId: "book", page: i + 1 }));

  it("同じ PDF でもページごとに積み、同じページは二重に積まない", async () => {
    const seen: (number | undefined)[] = [];
    const read = vi.fn(async (t: { fileId: string; page?: number }) => { seen.push(t.page); return null; });
    enqueueAiRead(pages(3), lang, read);
    enqueueAiRead(pages(4), lang, read);
    await idle();
    expect(seen).toEqual([1, 2, 3, 4]);
  });

  it("止めた 1 ページが読み終えても、次に待っている素材を外さない", async () => {
    let finish = () => {};
    const seen: string[] = [];
    const read = vi.fn((t: { fileId: string; page?: number }) => {
      seen.push(`${t.fileId}${t.page ?? ""}`);
      return seen.length === 1 ? new Promise<null>((r) => { finish = () => r(null); }) : Promise.resolve(null);
    });
    enqueueAiRead([...pages(5), { fileId: "img" }], lang, read);
    cancelAiReads("book");
    expect(pendingAiReads("book")).toBe(0);
    finish();
    await idle();
    expect(seen).toEqual(["book1", "img"]);
  });

  it("失敗の理由を素材ごとに残し、積み直すと消す", async () => {
    const err = new Error("x");
    enqueueAiRead(pages(1), lang, vi.fn(async () => { throw err; }));
    await idle();
    expect(lastAiReadError("book")).toBe(err);
    enqueueAiRead(pages(1), lang, vi.fn(async () => null));
    expect(lastAiReadError("book")).toBeUndefined();
    await idle();
  });
});

describe("止める", () => {
  type Opts = { signal?: AbortSignal };
  const hanging = () => vi.fn((_t: { fileId: string }, _l?: unknown, opts?: Opts) =>
    new Promise<{ text: string; model: string } | null>((resolve, reject) => {
      if (_t.fileId !== "a") return resolve({ text: "x", model: "m" });
      opts?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));

  it("いま読んでいる 1 枚も中断し、すぐ 0 になる。失敗には数えない", async () => {
    const read = hanging();
    enqueueAiRead([{ fileId: "a" }], lang, read as never);
    cancelAiReads("a");
    expect(pendingAiReads("a")).toBe(0);
    expect(getAiReadQueueState().running).toBe(0);
    await Promise.resolve();
    expect(read.mock.calls[0][2]?.signal?.aborted).toBe(true);
    expect(lastAiReadError("a")).toBeUndefined();
    expect(getAiReadQueueState()).toMatchObject({ failed: 0, aborted: false });
  });

  it("止めても、ほかの素材は続けて読む", async () => {
    const read = hanging();
    enqueueAiRead([{ fileId: "a" }, { fileId: "b" }], lang, read as never);
    cancelAiReads("a");
    await idle();
    expect(read.mock.calls.map((c) => c[0].fileId)).toEqual(["a", "b"]);
    expect(getAiReadQueueState()).toMatchObject({ done: 1, failed: 0 });
  });

  it("別の素材を止めても、いま読んでいる 1 枚は中断しない", () => {
    const read = hanging();
    enqueueAiRead([{ fileId: "a" }, { fileId: "b" }], lang, read as never);
    cancelAiReads("b");
    expect(read.mock.calls[0][2]?.signal?.aborted).toBe(false);
    expect(pendingAiReads("a")).toBe(1);
  });
});
