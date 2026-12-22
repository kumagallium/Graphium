// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../i18n";
import { dismissUndoNotice, showUndoNotice, UNDO_TOAST_MS, UndoToastHost } from "./undo-toast";

const host = () =>
  render(
    <LocaleProvider>
      <UndoToastHost />
    </LocaleProvider>,
  );

describe("UndoToastHost", () => {
  afterEach(() => {
    act(() => dismissUndoNotice());
    cleanup();
    vi.useRealTimers();
  });

  it("次の操作で入れ替わり、入れ替えた時点から数えて消える", () => {
    vi.useFakeTimers();
    host();
    act(() => showUndoNotice({ message: "a", onUndo: () => {} }));
    act(() => vi.advanceTimersByTime(UNDO_TOAST_MS - 1000));
    act(() => showUndoNotice({ message: "b", onUndo: () => {} }));
    act(() => vi.advanceTimersByTime(UNDO_TOAST_MS - 1));
    expect(screen.queryByText("b")).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("b")).toBeNull();
  });

  it("元に戻すを押すと 1 回だけ呼んで閉じる", () => {
    const onUndo = vi.fn();
    host();
    act(() => showUndoNotice({ message: "a", onUndo }));
    fireEvent.click(screen.getByRole("button"));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("undo-toast")).toBeNull();
  });
});
