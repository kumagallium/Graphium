// @vitest-environment jsdom
// スマホ幅の一覧: 1 件を題と 2 行目（並べ替えに使っている日付・フォルダ）で見せる
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { NoteListView } from "./NoteListView";
import type { GraphiumIndex, NoteIndexEntry } from "./index-file";

afterEach(cleanup);

let wide = false;
beforeEach(() => {
  wide = false;
  syncLocale("ja");
  window.matchMedia = ((query: string) => ({
    matches: wide,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

const entry = (noteId: string, title: string, extra: Partial<NoteIndexEntry> = {}): NoteIndexEntry => ({
  noteId,
  title,
  createdAt: "2026-11-03T03:00:00.000Z",
  modifiedAt: "2026-12-28T03:00:00.000Z",
  headings: [],
  labels: [],
  outgoingLinks: [],
  ...extra,
});
const index: GraphiumIndex = {
  version: 1,
  updatedAt: "2026-12-28T03:00:00.000Z",
  notes: [
    entry("a", "試作7", { noteContexts: ["カレー", "読書"], sourceDate: "2016" }),
    entry("b", "試作6", { author: "太郎" }),
  ],
};

async function show(props: Partial<Parameters<typeof NoteListView>[0]> = {}) {
  render(
    <LocaleProvider>
      <NoteListView noteIndex={index} onOpenNote={() => {}} onBack={() => {}} onDeleteNotes={async () => {}} {...props} />
    </LocaleProvider>,
  );
  await screen.findByText("試作7");
}
const lines = () => screen.queryAllByTestId("note-list-second-line").map((el) => el.textContent);
const sortBy = (from: RegExp, to: string) => {
  fireEvent.click(screen.getByRole("button", { name: from }));
  fireEvent.click(screen.getByRole("button", { name: to }));
};

describe("スマホ幅の一覧", () => {
  it("題の下に、並べ替えに使っている日付とフォルダを出す", async () => {
    await show();
    expect(lines().sort()).toEqual(["作成 2026-11-03", "作成 2026-11-03 · カレー · 読書"]);
    sortBy(/^作成日/, "更新日");
    expect(lines()[0]).toMatch(/^更新 2026-12-28 \d\d:\d\d/);
    sortBy(/^更新日/, "資料の日付");
    expect(lines().sort()).toEqual(["作成 2026-11-03", "資料 2016 · カレー · 読書"]);
  });

  it("開いているフォルダの名前は繰り返さない", async () => {
    await show({ selectedFolder: "カレー" });
    expect(lines()).toContain("作成 2026-11-03 · 読書");
  });

  it("全選択は並べ替えの左に 1 つだけ出て、全件に効く", async () => {
    await show();
    fireEvent.click(screen.getByLabelText("すべて選択"));
    expect(document.querySelectorAll('tr[aria-selected="true"]')).toHaveLength(2);
  });

  it("広い画面では表のまま", async () => {
    wide = true;
    await show();
    expect(lines()).toEqual([]);
    expect(screen.getByRole("columnheader", { name: /更新日/ })).toBeTruthy();
  });
});
