// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { QuickMemoWindow, SAVED_HOLD_MS } from "./QuickMemoWindow";
import { loadDraft } from "./draft";

function setup(submit = vi.fn(async (_id: string, _text: string) => true)) {
  const hide = vi.fn();
  render(
    <LocaleProvider>
      <QuickMemoWindow submit={submit} hide={hide} />
    </LocaleProvider>,
  );
  return { submit, hide, input: screen.getByRole("textbox") as HTMLTextAreaElement };
}
const send = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.keyDown(el, { key: "Enter", metaKey: true });
  });
};

describe("QuickMemoWindow", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("保存できたら空にして隠す", async () => {
    const { submit, hide, input } = setup();
    fireEvent.change(input, { target: { value: " メモ " } });
    await send(input);
    expect(submit).toHaveBeenCalledWith(expect.any(String), "メモ");
    expect(input.value).toBe("");
    expect(hide).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(SAVED_HOLD_MS));
    expect(hide).toHaveBeenCalledTimes(1);
    expect(loadDraft().text).toBe("");
  });

  it("失敗したら文も id も残し、送り直しは同じ id で届く", async () => {
    const submit = vi.fn(async () => false);
    const { hide, input } = setup(submit);
    fireEvent.change(input, { target: { value: "メモ" } });
    await send(input);
    await send(input);
    expect(input.value).toBe("メモ");
    expect(hide).not.toHaveBeenCalled();
    const calls = submit.mock.calls as unknown as [string, string][];
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(calls[1][0]);
  });

  it("Esc で隠しても書きかけは残る", () => {
    const { hide, input } = setup();
    fireEvent.change(input, { target: { value: "途中" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(hide).toHaveBeenCalled();
    expect(input.value).toBe("途中");
    expect(loadDraft().text).toBe("途中");
  });

  it("変換中の Enter と Esc では何もしない", async () => {
    const { submit, hide, input } = setup();
    fireEvent.change(input, { target: { value: "へんかん" } });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true, isComposing: true });
    expect(hide).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("空では送らず、続けて押しても 1 回だけ送る", async () => {
    let done: (v: boolean) => void = () => {};
    const submit = vi.fn(() => new Promise<boolean>((r) => (done = r)));
    const { input } = setup(submit);
    await send(input);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "x" } });
    await send(input);
    await send(input);
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => done(true));
  });
});
