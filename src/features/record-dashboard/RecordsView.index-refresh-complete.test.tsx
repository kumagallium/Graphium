// @vitest-environment jsdom
// ホームで検索した後、再入力なしでノート・素材の本文が検索結果に出るか。
// 既存の試用用データと、取り込み直後の横断検索テストの同期条件を使う。
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { currentScopeKey, lexicalSearch, useLexicalIndexSync, phraseHitsBySource } from "../lexical-search";
import { trialMediaIndex, trialNoteIndex, type TrialSet } from "../intake/intake-search-fixture";
import { RecordsView } from "./RecordsView";

vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({ id: "local", getAuthState: () => ({ userEmail: "trial@example.invalid" }) }),
}));
const media = {
  ...trialMediaIndex,
  media: trialMediaIndex.media.map((m) => ({
    ...m,
    ocrText: m.fileId === "pdf-log" ? "作業日誌 試験番号 TGK417 縁の細い割れ。" : "測定表 試験番号 TGK417 相対密度は 76%。",
  })),
};
const note = {
  title: "0821-meeting",
  pages: [{ blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "試験番号 TGK417 の結果を確認する。" }] }] }],
} as unknown as GraphiumDocument;

beforeEach(async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true, media: query, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("外部通信禁止"); }));
  vi.stubGlobal("indexedDB", new IDBFactory());
  syncLocale("ja");
  lexicalSearch.__resetForTest();
  await lexicalSearch.ensureLoaded(currentScopeKey()!);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  cleanup();
  lexicalSearch.__resetForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const q = "TGK417";
function openTrial(set: TrialSet, initialQuery = "") {
  const notes = trialNoteIndex(set);
  function Scenario() {
    useLexicalIndexSync({
      authenticated: true, noteIndex: notes, mediaIndex: media,
      getCachedDoc: () => note, loadDoc: async () => note,
    });
    return <RecordsView initialQuery={initialQuery} noteIndex={notes} mediaIndex={media} captureIndex={null}
              onOpenNote={vi.fn()} onOpenMedia={vi.fn()} onOpenMemo={vi.fn()} />;
  }
  render(<LocaleProvider><Scenario /></LocaleProvider>);
}
const enter = (value: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};
const snap = () => {
  const {state, pending, documents, generation} = lexicalSearch.getStatus();
  return {
    query: (screen.getByRole("searchbox") as HTMLInputElement).value,
    indexed: phraseHitsBySource(q, ["note", "wiki", "asset"]).size,
    shown: document.querySelectorAll(".rd-hits > li").length,
    empty: document.body.textContent?.includes("この言葉を含む記録はありません"),
    state, pending, documents, generation,
  };
};
describe("ホームの本文検索", () => {
  for (const route of ["直接入力", "検索語を引き継いでホームを開く", "PDFだけ"] as const) {
    it("同じ言葉のまま結果が増える " + route, async () => {
      const initial = route === "検索語を引き継いでホームを開く";
      const onlyPdf = route === "PDFだけ";
      openTrial(onlyPdf ? "pdfs" : "mixed", initial ? q : "");
      if (!initial) enter(q);
      const start = snap();
      await advance(1600);
      const partial = snap();
      await advance(1500);
      const end = snap();
      await advance(7000);
      const later = snap();
      enter("");
      enter(q);
      const retyped = snap();
      const states = [start, partial, end, later, retyped];
      const expected = onlyPdf ? [0, 0, 2, 2, 2] : [0, 1, 3, 3, 3];
      expect(fetch).not.toHaveBeenCalled();
      expect(states.map(s => s.query)).toEqual(expected.map(() => q));
      expect(states.map(s => s.indexed)).toEqual(expected);
      expect(retyped.shown).toBe(expected[4]);
      expect(states.map(s => s.shown)).toEqual(expected);
    });
  }
  it("同期が終わってから一度検索すれば3件出る", async () => {
    openTrial("mixed");
    await advance(3100);
    enter(q);
    expect(snap()).toMatchObject({ indexed: 3, shown: 3, empty: false });
    expect(fetch).not.toHaveBeenCalled();
  });
});
describe("ホームで議事メモだけ先に見つかった場合", () => {
  it("議事メモを見つけた後、言葉を変えずにPDFが追加される", async () => {
    openTrial("mixed");
    await advance(1600);
    enter(q);
    const partial = snap();
    await advance(1500);
    const end = snap();
    await advance(7000);
    const later = snap();
    enter("");
    enter(q);
    const retyped = snap();
    const states = [partial, end, later, retyped];
    expect(fetch).not.toHaveBeenCalled();
    expect(states.map(s => s.indexed)).toEqual([1,3,3,3]);
    expect(states.map(s => s.shown)).toEqual([1,3,3,3]);
  });
});
