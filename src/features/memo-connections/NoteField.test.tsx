// @vitest-environment jsdom
// 関連メモの「一言を足す」の欄。変換を確定する Enter で閉じないこと。

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { NoteField } from "./MemoConnectionSuggestions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function open() {
  const onCommit = vi.fn();
  render(<LocaleProvider><NoteField note={undefined} onCommit={onCommit} /></LocaleProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
  return { onCommit, input: screen.getByRole("textbox") as HTMLInputElement };
}

it("WebKit 順（compositionend の直後に普通の Enter）の変換確定では閉じず、次の Enter で保存する", () => {
  vi.useFakeTimers();
  const { onCommit, input } = open();
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "感じ" } });
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
  expect(onCommit).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toBeTruthy();
  vi.advanceTimersByTime(200);
  fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
  expect(onCommit).toHaveBeenCalledWith("感じ");
});

it("Blink 順（keyCode 229）の変換確定でも閉じない", () => {
  const { onCommit, input } = open();
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(onCommit).not.toHaveBeenCalled();
});

it("Esc は欄だけを閉じ、外側の Esc には届かない", () => {
  const onDocumentKey = vi.fn();
  document.addEventListener("keydown", onDocumentKey);
  const { onCommit, input } = open();
  fireEvent.keyDown(input, { key: "Escape", keyCode: 27 });
  document.removeEventListener("keydown", onDocumentKey);
  expect(onDocumentKey).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox")).toBeNull();
});
