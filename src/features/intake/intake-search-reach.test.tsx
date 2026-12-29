// @vitest-environment jsdom
// 取り込み直後に、本文にだけある言葉（TGK417）で探したとき、どこまで見つかるか
//
// - ノート一覧（いまの「ノートを検索する」の行き先）は、PDF の本文を探さない
// - 横断検索（⌘K の箱）は、ノートと PDF の両方を出す
// - 索引は取り込みより遅れてできる。横断検索は、開いたまま打ち直さなくても結果が増える

import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";
import { Composer } from "../composer/Composer";
import { lexicalSearch } from "../lexical-search";
import { NoteListView } from "../navigation/NoteListView";
import { indexTrialNote, indexTrialPdfs, trialMediaIndex, trialNoteIndex, type TrialSet } from "./intake-search-fixture";

const FILES = ["0821-meeting", "0819-log.pdf", "0819-results.pdf"];

beforeEach(async () => {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  (globalThis as { indexedDB: unknown }).indexedDB = new IDBFactory();
  syncLocale("ja");
  lexicalSearch.__resetForTest();
  await lexicalSearch.ensureLoaded("test:intake-search");
});
afterEach(cleanup);

/** 索引に載せ、画面へ知らせが届くまで待つ（知らせは 250 ms に 1 回へまとめられる） */
const indexThenNotify = (load: () => void) =>
  act(async () => {
    load();
    await new Promise((r) => setTimeout(r, 300));
  });

/** 画面に出ている資料 */
const found = () => FILES.filter((f) => (document.body.textContent ?? "").includes(f));

async function openNoteList(set: TrialSet) {
  await act(async () => {
    render(
      <LocaleProvider>
        <NoteListView noteIndex={trialNoteIndex(set)} onOpenNote={() => {}} onBack={() => {}} focusSearchSignal={1} />
      </LocaleProvider>,
    );
  });
  const box = document.activeElement as HTMLInputElement;
  expect(box.tagName).toBe("INPUT");
  return (query: string) => fireEvent.change(box, { target: { value: query } });
}

const openComposer = (set: TrialSet, prompt: string) =>
  render(
    <LocaleProvider>
      <Composer
        open
        mode="ask"
        prompt={prompt}
        onPromptChange={() => {}}
        onSubmit={() => {}}
        onClose={() => {}}
        noteIndex={trialNoteIndex(set)}
        onNoteSelect={() => {}}
        mediaIndex={trialMediaIndex}
        onMediaSelect={() => {}}
        canAskAi={false}
      />
    </LocaleProvider>,
  );

describe("ノート一覧の検索（いまの行き先）", () => {
  it("PDF 2 本だけ: 0 件", async () => {
    indexTrialPdfs();
    (await openNoteList("pdfs"))("TGK417");
    expect(found()).toEqual([]);
  });

  it("PDF と議事メモ: 議事メモの 1 件だけで、PDF があることは分からない", async () => {
    indexTrialNote();
    indexTrialPdfs();
    (await openNoteList("mixed"))("TGK417");
    expect(found()).toEqual(["0821-meeting"]);
  });

  // 既知の不具合: 絞り込みの useMemo の依存に bodyHits が無く、索引ができても打ち直すまで 0 件のまま。
  // 直すと、このテストが落ちて知らせる（そのときは it に変える）
  it.fails("索引より先に打っても、索引ができたら出る", async () => {
    (await openNoteList("mixed"))("TGK417");
    expect(screen.getByText("一致するノートがありません")).toBeTruthy();
    await indexThenNotify(indexTrialNote);
    expect(found()).toEqual(["0821-meeting"]);
  });

  it("索引より先に打ったときは、打ち直すと出る", async () => {
    const type = await openNoteList("mixed");
    type("TGK417");
    await indexThenNotify(indexTrialNote);
    expect(found()).toEqual([]);
    type("TGK41");
    type("TGK417");
    expect(found()).toEqual(["0821-meeting"]);
  });
});

describe("横断検索（案の行き先）", () => {
  it("PDF 2 本だけ: 2 件", () => {
    indexTrialPdfs();
    openComposer("pdfs", "TGK417");
    expect(found()).toEqual(["0819-log.pdf", "0819-results.pdf"]);
  });

  it("PDF と議事メモ: 3 件とも出る", () => {
    indexTrialNote();
    indexTrialPdfs();
    openComposer("mixed", "TGK417");
    expect(found()).toEqual(FILES);
  });

  it("「細い割れ」で作業日誌だけが出る", () => {
    indexTrialNote();
    indexTrialPdfs();
    openComposer("mixed", "細い割れ");
    expect(found()).toEqual(["0819-log.pdf"]);
  });

  it("索引より先に打っても、開いたまま結果が増える", async () => {
    openComposer("mixed", "TGK417");
    expect(found()).toEqual([]);
    await indexThenNotify(indexTrialNote);
    expect(found()).toEqual(["0821-meeting"]);
    await indexThenNotify(indexTrialPdfs);
    expect(found()).toEqual(FILES);
  });
});
