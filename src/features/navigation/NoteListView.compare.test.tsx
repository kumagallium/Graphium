// @vitest-environment jsdom
// 一覧の「並べて比べる」: ステップのあるノートを 2 件以上選んだときだけ表に出る
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { NoteListView } from "./NoteListView";
import type { NoteIndexEntry } from "./index-file";

afterEach(cleanup);
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

const at = new Date().toISOString();
const entry = (noteId: string, steps: boolean): NoteIndexEntry => ({
  noteId,
  title: noteId,
  modifiedAt: at,
  createdAt: at,
  headings: [],
  labels: [],
  outgoingLinks: [],
  ...(steps ? { steps: [{ blockId: `${noteId}-s`, text: "Bake" }] } : {}),
});

it("ステップのあるノートが 2 件そろうまでは出さず、ナレッジ化も表に残す", async () => {
  const onCompareNotes = vi.fn();
  render(
    <LocaleProvider>
      <NoteListView
        noteIndex={{ version: 1, updatedAt: at, notes: [entry("plain", false), entry("one", true), entry("two", true)] }}
        onOpenNote={() => {}}
        onBack={() => {}}
        onDeleteNotes={(async () => {}) as any}
        onShareSelected={() => {}}
        onSetNoteContexts={(async () => {}) as any}
        onIngestNotes={(async () => {}) as any}
        onExportNotes={() => {}}
        onCompareNotes={onCompareNotes}
      />
    </LocaleProvider>,
  );
  await screen.findByText("one");
  // 選択は mousedown で起きる（行ドラッグの範囲選択と同じ道）
  const pick = (title: string) => {
    fireEvent.mouseDown(screen.getByText(title).closest("tr")!.querySelector("input[type=checkbox]")!.parentElement!);
    fireEvent.mouseUp(window);
  };
  pick("plain");
  pick("one");
  expect(screen.queryByText("Compare side by side")).toBeNull();
  expect(screen.getByText("Add to Knowledge")).toBeTruthy();
  pick("two");
  fireEvent.click(screen.getByText("Compare side by side"));
  expect(onCompareNotes).toHaveBeenCalledWith(["plain", "one", "two"]);
  expect(screen.queryByText("Add to Knowledge")).toBeNull();
});
