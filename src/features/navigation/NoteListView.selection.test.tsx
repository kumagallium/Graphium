// @vitest-environment jsdom
// 一覧から消えたノートは、選択からも外れる（見えない行が書き出し・削除の対象に残らない）。
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { NoteListView } from "./NoteListView";
import type { NoteIndexEntry } from "./index-file";

const NOW = new Date().toISOString();

const entry = (noteId: string): NoteIndexEntry => ({
  noteId,
  source: "human",
  title: noteId,
  modifiedAt: NOW,
  createdAt: NOW,
  headings: [],
  labels: [],
  outgoingLinks: [],
});

beforeAll(() => {
  syncLocale("ja");
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function setup(notes: NoteIndexEntry[]) {
  const onExportNotes = vi.fn();
  const view = (list: NoteIndexEntry[]) => (
    <LocaleProvider>
      <NoteListView
        noteIndex={{ version: 1, updatedAt: NOW, notes: list }}
        onOpenNote={() => {}}
        onBack={() => {}}
        onDeleteNotes={async () => {}}
        onExportNotes={onExportNotes}
      />
    </LocaleProvider>
  );
  const mounted = render(view(notes));
  return { onExportNotes, update: (list: NoteIndexEntry[]) => mounted.rerender(view(list)) };
}

// ゴミ箱・アーカイブへ移したノートも、一覧に渡る索引からは外れている（use-file-manager）
it("選んだあとに一覧から無くなったノートは、書き出しの対象に残らない", async () => {
  const { onExportNotes, update } = setup([entry("試作7"), entry("試作8")]);
  await screen.findByText("試作8");
  fireEvent.click(screen.getByLabelText("すべて選択"));
  update([entry("試作7")]);
  await waitFor(() => expect(screen.queryByText("試作8")).toBeNull());
  fireEvent.click(screen.getByText("書き出す…"));
  expect(onExportNotes).toHaveBeenCalledWith(["試作7"]);
});

it("検索で隠れているだけのノートは、選んだままにする", async () => {
  const { onExportNotes } = setup([entry("試作7"), entry("試作8")]);
  await screen.findByText("試作8");
  fireEvent.click(screen.getByLabelText("すべて選択"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "試作7" } });
  await waitFor(() => expect(screen.queryByText("試作8")).toBeNull());
  fireEvent.click(screen.getByText("書き出す…"));
  expect(onExportNotes).toHaveBeenCalledWith(["試作7", "試作8"]);
});
