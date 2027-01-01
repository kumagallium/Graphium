// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import { CitePickerModal } from "./CitePickerModal";
import { QuoteDestinationModal } from "./QuoteDestinationModal";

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

describe("QuoteDestinationModal（ノートがまだ無いとき）", () => {
  function openWith(notes: NoteIndexEntry[] | null) {
    const onPick = vi.fn();
    const onPickNewNote = vi.fn();
    const onClose = vi.fn();
    render(
      <LocaleProvider>
        <QuoteDestinationModal
          noteIndex={notes ? ({ notes } as unknown as GraphiumIndex) : null}
          recentNoteIds={[]}
          onPick={onPick}
          onPickNewNote={onPickNewNote}
          onClose={onClose}
        />
      </LocaleProvider>,
    );
    return { onPick, onPickNewNote, onClose, confirm: screen.getAllByRole("button").slice(-1)[0] as HTMLButtonElement };
  }

  it("検索欄を出さず、新しいノートに引用できる", () => {
    const { onPick, onPickNewNote, onClose, confirm } = openWith([]);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(confirm);
    expect(onPickNewNote).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("⌘Enter でも確定できる", () => {
    const { onPickNewNote } = openWith([]);
    fireEvent.keyDown(document, { key: "Enter", metaKey: true });
    expect(onPickNewNote).toHaveBeenCalledTimes(1);
  });

  it("AI のページだけのときも、ノートは無いものとして扱う", () => {
    const { confirm } = openWith([{ ...note("w", "topic"), source: "ai", wikiKind: "topic" } as NoteIndexEntry]);
    expect(confirm.disabled).toBe(false);
  });

  it("一覧を読み込んでいる間と、検索で 0 件のときは、新しいノートを作らない", () => {
    expect(openWith(null).confirm.disabled).toBe(true);
    cleanup();
    const { confirm } = openWith([note("a", "alpha")]);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "zzz" } });
    expect(confirm.disabled).toBe(true);
  });
});
