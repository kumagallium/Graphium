// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import type { NoteIndexEntry } from "../navigation/index-file";
import { CitePickerModal } from "./CitePickerModal";

const note = (noteId: string, title: string) =>
  ({ noteId, title, modifiedAt: "2026-01-01T00:00:00Z" }) as NoteIndexEntry;

function open() {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(
    <LocaleProvider>
    <CitePickerModal
      noteIndex={null}
      destination={{ title: "行き先", confirmLabel: "引用", notes: [note("a", "alpha"), note("b", "beta")], defaultId: "a" }}
      onConfirm={onConfirm}
      onClose={onClose}
    />
    </LocaleProvider>,
  );
  return { onConfirm, onClose, input: screen.getByRole("textbox") };
}

afterEach(cleanup);

describe("CitePickerModal（行き先を選ぶ）", () => {
  it("検索で隠れた選択は、確定しない（窓も閉じない）", () => {
    const { onConfirm, onClose, input } = open();
    fireEvent.change(input, { target: { value: "beta" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect((screen.getByRole("button", { name: "引用" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Esc は窓だけを閉じ、下の画面には届かない。変換の取り消しでは閉じない", () => {
    const below = vi.fn();
    document.addEventListener("keydown", below);
    const { onClose, input } = open();
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(below).not.toHaveBeenCalled();
    document.removeEventListener("keydown", below);
  });
});
