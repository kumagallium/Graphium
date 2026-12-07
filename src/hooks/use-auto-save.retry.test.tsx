// @vitest-environment jsdom
// 保存が「ほかの保存の最中」で書かれなかったときのやり直し（use-auto-save の retrySignal）。
// 以前は、false で戻った保存はやり直されず、編集は次に打つかページを離れるまで未保存のままだった。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { SAVE_RETRY_DELAY_MS, useAutoSave } from "./use-auto-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 外から解決できる合図 */
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("useAutoSave: 書けなかった保存のやり直し", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("合図が解決したら、もう一度保存する（そのときの最新の onSave で）", async () => {
    const freed = signal();
    const saved: string[] = [];
    let busy = true;
    const retrySignal = vi.fn(() => freed.promise);
    const { result, rerender } = renderHook(
      ({ text }: { text: string }) =>
        useAutoSave(() => {
          if (busy) return false;
          saved.push(text);
          return true;
        }, undefined, retrySignal),
      { initialProps: { text: "v1" } },
    );

    await act(async () => {
      result.current.markDirty();
      result.current.saveNow();
    });
    expect(saved).toEqual([]);
    expect(result.current.hasUnsaved()).toBe(true);
    expect(result.current.dirty).toBe(true);
    expect(retrySignal).toHaveBeenCalledTimes(1);

    // 空くまでは何もしない
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(saved).toEqual([]);

    rerender({ text: "v2" });
    busy = false;
    await act(async () => {
      freed.resolve();
      await vi.advanceTimersByTimeAsync(SAVE_RETRY_DELAY_MS);
    });
    expect(saved).toEqual(["v2"]);
    expect(result.current.hasUnsaved()).toBe(false);
    expect(result.current.dirty).toBe(false);
    // 書けたあとは繰り返さない
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(saved).toEqual(["v2"]);
  });

  it("合図が null（失敗した保存）なら、やり直さない", async () => {
    const onSave = vi.fn(() => false);
    const { result } = renderHook(() => useAutoSave(onSave, undefined, () => null));
    await act(async () => {
      result.current.markDirty();
      result.current.saveNow();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(result.current.hasUnsaved()).toBe(true);
  });

  it("合図を渡さなければ、これまでどおりやり直さない", async () => {
    const onSave = vi.fn(() => false);
    const { result } = renderHook(() => useAutoSave(onSave));
    await act(async () => {
      result.current.markDirty();
      result.current.saveNow();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("空く前に打ち直して自動保存が予約されていたら、やり直しを重ねない（保存は 1 回）", async () => {
    const freed = signal();
    let busy = true;
    const onSave = vi.fn(() => !busy);
    const { result } = renderHook(() => useAutoSave(onSave, undefined, () => (busy ? freed.promise : null)));
    await act(async () => {
      result.current.markDirty();
      result.current.saveNow();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    busy = false;
    await act(async () => {
      result.current.markDirty(); // 3 秒後の自動保存を予約
      freed.resolve();
      await vi.advanceTimersByTimeAsync(SAVE_RETRY_DELAY_MS + 10);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(result.current.hasUnsaved()).toBe(false);
  });

  it("空く前にアンマウントしたら、やり直さない（未保存はアンマウント時の書き出しが持っていく）", async () => {
    const freed = signal();
    const onSave = vi.fn(() => false);
    const flushed: boolean[] = [];
    const { result, unmount } = renderHook(() =>
      useAutoSave(onSave, (ready) => { void ready.then((ok) => flushed.push(ok)); }, () => freed.promise),
    );
    await act(async () => {
      result.current.markDirty();
      result.current.saveNow();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      freed.resolve();
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    // 未保存の印が残っていたので、書き出しが呼ばれている
    expect(flushed).toEqual([true]);
  });

  it("やり直しも書けなければ、もう一度合図を聞く（合図が null になったら止まる）", async () => {
    const first = signal();
    const signals: (Promise<void> | null)[] = [first.promise, null];
    const onSave = vi.fn(() => false);
    const { result } = renderHook(() => useAutoSave(onSave, undefined, () => signals.shift() ?? null));
    await act(async () => {
      result.current.markDirty();
      result.current.saveNow();
    });
    await act(async () => {
      first.resolve();
      await vi.advanceTimersByTimeAsync(SAVE_RETRY_DELAY_MS);
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(onSave).toHaveBeenCalledTimes(2);
  });
});
