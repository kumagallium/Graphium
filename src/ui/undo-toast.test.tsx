// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { UNDO_TOAST_MS, useUndoToast } from "./undo-toast";

describe("useUndoToast", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("次の操作で入れ替わり、入れ替えた時点から数えて消える", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useUndoToast());
    act(() => result.current.show({ message: "a", onUndo: () => {} }));
    act(() => vi.advanceTimersByTime(UNDO_TOAST_MS - 1000));
    act(() => result.current.show({ message: "b", onUndo: () => {} }));
    act(() => vi.advanceTimersByTime(UNDO_TOAST_MS - 1));
    expect(result.current.notice?.message).toBe("b");
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.notice).toBeNull();
  });
});
