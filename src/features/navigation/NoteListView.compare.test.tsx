// @vitest-environment jsdom
// 一覧の「並べて比べる」: ステップの有無を問わず、2 件以上選んだら表に出る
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

const show = (notes: NoteIndexEntry[], onCompareNotes: (ids: string[]) => void) =>
  render(
    <LocaleProvider>
      <NoteListView
        noteIndex={{ version: 1, updatedAt: at, notes }}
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

// 選択は mousedown で起きる（行ドラッグの範囲選択と同じ道）
const pick = (title: string) => {
  fireEvent.mouseDown(screen.getByText(title).closest("tr")!.querySelector("input[type=checkbox]")!.parentElement!);
  fireEvent.mouseUp(window);
};

it("1 件では出さず、ナレッジ化も表に残す", async () => {
  show([entry("plain", false), entry("one", true)], vi.fn());
  await screen.findByText("one");
  pick("one");
  expect(screen.queryByText("Compare side by side")).toBeNull();
  expect(screen.getByText("Add to Knowledge")).toBeTruthy();
});

it("ステップの無い 2 件でも出て、ナレッジ化は「その他」へ回る", async () => {
  const onCompareNotes = vi.fn();
  show([entry("plain", false), entry("memo", false)], onCompareNotes);
  await screen.findByText("memo");
  pick("plain");
  pick("memo");
  fireEvent.click(screen.getByText("Compare side by side"));
  expect(onCompareNotes).toHaveBeenCalledWith(["plain", "memo"]);
  expect(screen.queryByText("Add to Knowledge")).toBeNull();
});
