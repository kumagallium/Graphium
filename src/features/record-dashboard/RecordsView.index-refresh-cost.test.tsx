// @vitest-environment jsdom
// 開いたままのホームの検索が、索引の変化をもれなく拾い、かつ引き直しすぎないか。
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";
import { currentScopeKey, lexicalSearch } from "../lexical-search";
import { trialMediaIndex, trialNoteIndex } from "../intake/intake-search-fixture";
import { RecordsView } from "./RecordsView";

vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({ id: "local", getAuthState: () => ({ userEmail: "trial@example.invalid" }) }),
}));

const q = "TGK417";
const PDF_A = "pdf-log";
const PDF_B = "pdf-results";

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const put = (id: string, text: string, v = text) => act(() => { lexicalSearch.upsertAsset(id, `${id}.pdf`, text, v); });
const shown = () => document.querySelectorAll(".rd-hits > li").length;
const box = () => screen.getByRole("searchbox") as HTMLInputElement;
const enter = (value: string) => fireEvent.change(box(), { target: { value } });

function open() {
  const view = render(
    <LocaleProvider>
      <RecordsView
        noteIndex={trialNoteIndex("pdfs")} mediaIndex={trialMediaIndex} captureIndex={null}
        onOpenNote={vi.fn()} onOpenMedia={vi.fn()} onOpenMemo={vi.fn()}
      />
    </LocaleProvider>,
  );
  return view;
}

describe("開いたままのホームの検索と、索引の変化", () => {
  it("件数が同じままの差し替えと、入れ替えと、削除も結果に出る", async () => {
    await put(PDF_A, "まだ関係のない文");
    await put(PDF_B, `試験番号 ${q}`);
    open();
    enter(q);
    expect(shown()).toBe(1);

    const { documents } = lexicalSearch.getStatus();
    await put(PDF_A, `書き直した本文 ${q}`);
    await wait(300);
    expect(lexicalSearch.getStatus().documents).toBe(documents);
    expect(shown()).toBe(2);

    await put(PDF_B, "番号を消した本文");
    await wait(300);
    expect(lexicalSearch.getStatus().documents).toBe(documents);
    expect(shown()).toBe(1);

    act(() => { lexicalSearch.removeSource(PDF_A); });
    await wait(300);
    expect(shown()).toBe(0);
    expect(box().value).toBe(q);
  });

  it("作り直しと保存先の切り替えで、前の結果を残さない", async () => {
    await put(PDF_A, `試験番号 ${q}`);
    open();
    enter(q);
    expect(shown()).toBe(1);

    vi.useRealTimers();
    await act(async () => { await lexicalSearch.reset(); });
    expect(shown()).toBe(0);
    act(() => { lexicalSearch.upsertAsset(PDF_A, "a.pdf", `試験番号 ${q}`, "v2"); });
    await vi.waitFor(() => expect(shown()).toBe(1));

    await act(async () => { await lexicalSearch.ensureLoaded("local:another"); });
    expect(shown()).toBe(0);
  });

  it("結果が増えても、入力中の言葉とフォーカスを保つ", async () => {
    open();
    box().focus();
    enter(q);
    expect(shown()).toBe(0);
    await put(PDF_A, `試験番号 ${q}`);
    await wait(300);
    expect(shown()).toBe(1);
    expect(document.activeElement).toBe(box());
    expect(box().value).toBe(q);
  });

  it("探していないあいだは、索引が増えても本文を検索しない", async () => {
    const search = vi.spyOn(lexicalSearch, "search");
    const subscribe = vi.spyOn(lexicalSearch, "subscribeContent");
    open();
    for (let i = 0; i < 20; i++) await put(`x${i}`, `本文 ${q}`);
    await wait(3000);
    expect(search).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();

    enter(q);
    expect(subscribe).toHaveBeenCalledTimes(1);
    enter("");
    search.mockClear();
    await put("later", `本文 ${q}`);
    await wait(3000);
    expect(search).not.toHaveBeenCalled();
  });

  it("300 件を続けて取り込んでも、引き直しは 1 秒に 1 回まで。終わったら最後の結果になる", async () => {
    open();
    enter(q);
    const search = vi.spyOn(lexicalSearch, "search");
    const perSnapshot = (() => {
      enter(`${q} `);
      const n = search.mock.calls.length;
      enter(q);
      search.mockClear();
      return n;
    })();
    expect(perSnapshot).toBeGreaterThan(0);
    const ids = Array.from({ length: 300 }, (_, i) => (i === 0 ? PDF_A : i === 299 ? PDF_B : `x${i}`));
    let done = false;
    act(() => {
      void lexicalSearch.reconcile(
        ids.map((sourceId) => ({ sourceId, kind: "asset" as const, fingerprint: "v1" })),
        async (d) => ({ kind: "asset", sourceId: d.sourceId, title: d.sourceId, fingerprint: d.fingerprint, chunks: [{ chunkId: "0", text: `試験番号 ${q}` }] }),
        { kinds: ["asset"], delayMs: 20 },
      ).then(() => { done = true; });
    });
    const startedAt = Date.now();
    while (!done) await wait(100);
    const seconds = (Date.now() - startedAt) / 1000;
    await wait(300);
    // 途中は 1 秒に 1 回まで＋終わったときの 1 回
    expect(seconds).toBeGreaterThan(5);
    expect(search.mock.calls.length / perSnapshot).toBeLessThanOrEqual(Math.ceil(seconds) + 1);
    expect(search.mock.calls.length / perSnapshot).toBeGreaterThan(2);
    expect(shown()).toBe(2);
  });
});
