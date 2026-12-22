import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDelayedRemoval, REMOVAL_DELAY_MS } from "./delayed-removal";

function setup(canHold = true) {
  const held = new Set<string>();
  const remove = vi.fn(async (_id: string) => {});
  let shown: ReadonlySet<string> = new Set();
  const removal = createDelayedRemoval({
    hold: (id) => {
      if (canHold) held.add(id);
      return canHold;
    },
    release: (id) => held.delete(id),
    remove,
    onChange: (ids) => {
      shown = ids;
    },
  });
  return { removal, held, remove, shown: () => [...shown] };
}

describe("delayed removal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("待ち時間が経つまでは消さず、送信の対象からは外す", async () => {
    const s = setup();
    s.removal.request("a");
    expect(s.shown()).toEqual(["a"]);
    expect(s.held.has("a")).toBe(true);
    await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS - 1);
    expect(s.remove).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.remove).toHaveBeenCalledWith("a");
    expect(s.shown()).toEqual([]);
    expect(s.held.size).toBe(0);
  });

  it("元に戻すと消さず、送信の対象に戻る", async () => {
    const s = setup();
    s.removal.request("a");
    s.removal.undo("a");
    await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS * 2);
    expect(s.remove).not.toHaveBeenCalled();
    expect(s.shown()).toEqual([]);
    expect(s.held.size).toBe(0);
  });

  it("画面を離れたら、待っている分はすべて残す", async () => {
    const s = setup();
    s.removal.request("a");
    s.removal.request("b");
    s.removal.cancelAll();
    await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS * 2);
    expect(s.remove).not.toHaveBeenCalled();
    expect(s.held.size).toBe(0);
  });

  it("送り始めたものは受け付けない", async () => {
    const s = setup(false);
    s.removal.request("a");
    await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS * 2);
    expect(s.shown()).toEqual([]);
    expect(s.remove).not.toHaveBeenCalled();
  });
});
