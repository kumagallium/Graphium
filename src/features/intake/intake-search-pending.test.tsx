// @vitest-environment jsdom
// 取り込んだ資料を検索するとき、議事メモだけで結果が確定したように見せない。
// 保存先を模擬し、本文を読み取り済みのPDFで実際の同期予約と横断検索を組み合わせる。
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { Composer } from "../composer/Composer";
import { currentScopeKey, desiredNoteSources, lexicalSearch, useLexicalIndexSync } from "../lexical-search";
import type { GraphiumIndex } from "../navigation/index-file";
import { trialMediaIndex, trialNoteIndex, type TrialSet } from "./intake-search-fixture";

vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    id: "local",
    getAuthState: () => ({ userEmail: "trial@example.invalid" }),
  }),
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
  Element.prototype.scrollIntoView = () => {}; // jsdom には無い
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
  expect(fetch).not.toHaveBeenCalled();
  cleanup();
  lexicalSearch.__resetForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type TrialOptions = {
  query?: string;
  loadDoc?: () => Promise<GraphiumDocument | null>;
  withMedia?: boolean;
};
function openTrial(set: TrialSet, ai: boolean, { query = "TGK417", loadDoc = async () => note, withMedia = true }: TrialOptions = {}) {
  const onSubmit = vi.fn();
  const onSeeInRecords = vi.fn();
  const onClose = vi.fn();
  function Scenario({ notes, prompt }: { notes: GraphiumIndex; prompt: string }) {
    useLexicalIndexSync({ authenticated: true, noteIndex: notes, mediaIndex: media, getCachedDoc: () => undefined, loadDoc });
    return (
      <LocaleProvider>
        <Composer
          open mode="ask" prompt={prompt} onPromptChange={() => {}} onSubmit={onSubmit}
          onClose={onClose} noteIndex={notes} onNoteSelect={() => {}}
          mediaIndex={media} onMediaSelect={withMedia ? () => {} : undefined}
          canAskAi={ai} onSeeInRecords={onSeeInRecords}
        />
      </LocaleProvider>
    );
  }
  const notes = trialNoteIndex(set);
  const view = render(<Scenario notes={notes} prompt={query} />);
  return {
    onSubmit,
    onSeeInRecords,
    onClose,
    unmount: view.unmount,
    type: (prompt: string) => view.rerender(<Scenario notes={notes} prompt={prompt} />),
    /** 索引済みのノートを保存し直す（更新日時だけが変わる） */
    saveNote: () =>
      view.rerender(
        <Scenario notes={{ ...notes, notes: notes.notes.map((n) => ({ ...n, modifiedAt: "2026-12-31T00:00:00.000Z" })) }} prompt={query} />,
      ),
  };
}

const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};
const settle = async () => {
  await advance(1500);
  expect(lexicalSearch.getStatus().state).toBe("ready");
};
const snapshot = () => {
  const body = document.body.textContent ?? "";
  const status = lexicalSearch.getStatus();
  return {
    count: ["0821-meeting", "0819-log.pdf", "0819-results.pdf"].filter(f => body.includes(f)).length,
    empty: body.includes("一致するものはありません"),
    waiting: body.includes("本文の検索を準備中です。結果が増えることがあります。"),
    state: status.state, pending: status.pending,
  };
};

describe("取り込み直後の横断検索", () => {
  for (const ai of [false, true]) {
    it("再入力なしで0→1→3件、通常のEnterでAIに送らない。AI設定 " + ai, async () => {
      const { onSubmit, onSeeInRecords } = openTrial("mixed", ai);
      const start = snapshot();
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
      expect(onSubmit).not.toHaveBeenCalled();
      expect(onSeeInRecords).toHaveBeenCalledWith("TGK417");
      await advance(1600);
      const partial = snapshot();
      await settle();
      const end = snapshot();
      expect([start.count, partial.count, end.count]).toEqual([0, 1, 3]);
    });
    it("準備中は0件と断定せず、1件でも案内を維持する。AI設定 " + ai, async () => {
      openTrial("mixed", ai);
      const start = snapshot();
      await advance(1600);
      const partial = snapshot();
      await settle();
      const end = snapshot();
      expect([start, partial, end].map(({ count, empty, waiting }) => [count, empty, waiting]), JSON.stringify({ start, partial, end })).toEqual([
        [0, false, true], [1, false, true], [3, false, false],
      ]);
    });
  }
  it("PDFだけでも、準備後は2件を表示する", async () => {
    openTrial("pdfs", false);
    await advance(1600);
    await settle();
    expect(snapshot()).toMatchObject({ count: 2, waiting: false, empty: false });
  });
  it("準備後も一致しない語では、通常の0件表示に戻す", async () => {
    openTrial("mixed", true, { query: "ZZZZZZZZ9999" });
    expect(snapshot()).toMatchObject({ count: 0, waiting: true, empty: false });
    await advance(1600);
    await settle();
    expect(snapshot()).toMatchObject({ count: 0, waiting: false, empty: true });
  });

  it("空欄・ラベルだけの言葉・素材を探さない画面では、関係のない準備を知らせない", async () => {
    const { type } = openTrial("mixed", false, { query: "" });
    expect(snapshot().waiting).toBe(false);
    type("#procedure");
    expect(snapshot().waiting).toBe(false);
    type("TGK417");
    expect(snapshot().waiting).toBe(true);
    cleanup();

    openTrial("pdfs", false, { withMedia: false });
    expect(lexicalSearch.getStatus().awaitingKinds).toEqual(["asset"]);
    expect(snapshot()).toMatchObject({ waiting: false, empty: true });
  });

  it("索引済みのノートを保存し直しても、準備中とは言わない", async () => {
    const { saveNote } = openTrial("mixed", false);
    await advance(1600);
    await settle();
    saveNote();
    expect(snapshot()).toMatchObject({ count: 3, waiting: false });
    await advance(1250);
    expect(snapshot()).toMatchObject({ count: 3, waiting: false });
  });

  it("読めなかったノートがあっても、案内を出し続けず、同じ中身の同期で出し直さない", async () => {
    openTrial("mixed", false, { loadDoc: async () => { throw new Error("読めない"); } });
    expect(snapshot().waiting).toBe(true);
    await advance(1600);
    await settle();
    expect(snapshot()).toMatchObject({ count: 2, waiting: false });

    const desired = desiredNoteSources(trialNoteIndex("mixed").notes);
    expect(desired).toHaveLength(1);
    lexicalSearch.expect(desired, ["note", "wiki"]);
    expect(lexicalSearch.getStatus().awaitingKinds).toEqual([]);
    // 中身が変われば読み直すので、また増えうる
    lexicalSearch.expect([{ ...desired[0], fingerprint: "changed" }], ["note", "wiki"]);
    expect(lexicalSearch.getStatus().awaitingKinds).toEqual(["note"]);
  });

  it("画面を閉じる・保存先が替わると、予約は残らない", async () => {
    const { unmount } = openTrial("mixed", false);
    expect(lexicalSearch.getStatus().awaitingKinds).toEqual(["asset", "note"]);
    unmount();
    expect(lexicalSearch.getStatus().awaitingKinds).toEqual([]);

    openTrial("mixed", false);
    expect(snapshot().waiting).toBe(true);
    await act(async () => { await lexicalSearch.ensureLoaded("local:another"); });
    expect(snapshot().waiting).toBe(false);
  });

  it("案内は選ぶ対象にもフォーカスの行き先にもならず、読み上げの枠は 1 つのまま", async () => {
    const { onSeeInRecords, onSubmit, onClose } = openTrial("mixed", true);
    await advance(100);
    const box = screen.getByRole("textbox");
    const region = screen.getByRole("status");
    expect(document.activeElement).toBe(box);
    expect(region.querySelector("button, a, input, [tabindex]")).toBeNull();

    // 0 件のときの行は「記録で探す」「AI に聞く」の 2 つ。↓ と ↑ で最初の行に戻る
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSeeInRecords).toHaveBeenCalledWith("TGK417");
    expect(onSubmit).not.toHaveBeenCalled();

    const text = region.firstChild;
    await advance(1500);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.firstChild).toBe(text);
    await settle();
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("");
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
