// @vitest-environment jsdom
// 一覧の検索は、入れた言葉が本文にあるノートを件数の上限で落とさない。
import { afterEach, beforeAll, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { bestHitsBySource, lexicalSearch } from "../lexical-search";
import { NoteListView } from "./NoteListView";
import type { NoteIndexEntry } from "./index-file";

const NOW = new Date().toISOString();
const entry = (noteId: string): NoteIndexEntry => ({
  noteId, source: "human", title: noteId, modifiedAt: NOW, createdAt: NOW, headings: [], labels: [], outgoingLinks: [],
});

beforeAll(async () => {
  syncLocale("ja");
  window.matchMedia = ((query: string) => ({
    matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  await lexicalSearch.ensureLoaded("note-list-search-test");
  // 短いナレッジほど点数が高く、ノートより先に枠を埋める
  for (let i = 0; i < 230; i++) {
    lexicalSearch.upsertWiki(`w${i}`, `w${i}`, [{ sectionId: "0", text: "焼結" }], "1");
  }
  const text = `${"記録した条件と結果。".repeat(30)}焼結は 900 ℃`;
  lexicalSearch.upsert({ kind: "note", sourceId: "試作7", title: "試作7", fingerprint: "1", chunks: [{ chunkId: "0", text }] });
});
afterEach(cleanup);

it("ナレッジが多くても、本文にその言葉があるノートが残る", async () => {
  // 前提: ナレッジも一緒に探すと、ノートは 200 件の枠から漏れる
  expect(bestHitsBySource("焼結", ["note", "wiki"], { limit: 200 }).has("試作7")).toBe(false);
  render(
    <LocaleProvider>
      <NoteListView
        noteIndex={{ version: 1, updatedAt: NOW, notes: [entry("試作7"), entry("関係なし")] }}
        onOpenNote={() => {}}
        onBack={() => {}}
        onDeleteNotes={async () => {}}
      />
    </LocaleProvider>,
  );
  await screen.findByText("関係なし");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "焼結" } });
  await waitFor(() => expect(screen.queryByText("関係なし")).toBeNull());
  expect(screen.getByText("試作7")).toBeTruthy();
});
