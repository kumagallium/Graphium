import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQuickMemoHandler, READY_TIMEOUT_MS } from "./main-bridge";

describe("createQuickMemoHandler", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("索引を読み込み終えるまで保存しない", async () => {
    let ready = false;
    const save = vi.fn(async () => true);
    const reply = vi.fn();
    const handle = createQuickMemoHandler({ isReady: () => ready, save, reply });
    const done = handle({ id: "a", text: "x" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
    ready = true;
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(save).toHaveBeenCalledWith("x");
    expect(reply).toHaveBeenCalledWith("a", true);
  });

  it("読み込みが終わらなければ、保存せずに失敗を返す", async () => {
    const save = vi.fn(async () => true);
    const reply = vi.fn();
    const handle = createQuickMemoHandler({ isReady: () => false, save, reply });
    const done = handle({ id: "a", text: "x" });
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 500);
    await done;
    expect(save).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith("a", false);
  });

  it("同じ id は 1 回だけ保存し、どの送信にも成功を返す", async () => {
    const save = vi.fn(async () => true);
    const reply = vi.fn();
    const handle = createQuickMemoHandler({ isReady: () => true, save, reply });
    await Promise.all([handle({ id: "a", text: "x" }), handle({ id: "a", text: "x" })]);
    await handle({ id: "a", text: "x" });
    expect(save).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls).toEqual([["a", true], ["a", true], ["a", true]]);
  });

  it("同じ id でも、書き足された文は保存する", async () => {
    const save = vi.fn(async (_: string) => true);
    const handle = createQuickMemoHandler({ isReady: () => true, save, reply: vi.fn() });
    await handle({ id: "a", text: "x" });
    await handle({ id: "a", text: "x と続き" });
    expect(save.mock.calls.map((c) => c[0])).toEqual(["x", "x と続き"]);
  });

  it("失敗したメモは送り直せる", async () => {
    const save = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(true);
    const reply = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const handle = createQuickMemoHandler({ isReady: () => true, save, reply });
    for (let i = 0; i < 3; i++) await handle({ id: "a", text: "x" });
    expect(reply.mock.calls.map((c) => c[1])).toEqual([false, false, true]);
  });
});
