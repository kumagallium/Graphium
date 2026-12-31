// @vitest-environment jsdom
// ⌘K の素の Enter を AI に倒さない回帰ガード
//
// 一致が無いとき、素の Enter が AI への質問になっていた（探したかったのに AI に聞いてしまう）。
// 確かめるのは次の 4 点:
// - 一致が無く「記録で探す」があれば、Enter はそちらを開き、AI には送らない
// - 一致も「記録で探す」も無ければ、Enter は何もしない
// - ⌘+Enter はこれまでどおり AI に送る
// - ↓ で AI の行を選んでからの Enter は AI に送る
//
// 開いているあいだに候補が増減しても、選んだ行から選択がずれないことも確かめる
// （番号で覚えていたため、候補が減ると「記録で探す」の選択が AI の行へ移っていた）

import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, fireEvent } from "@testing-library/react";
import { LocaleProvider } from "@/i18n";
import { Composer } from "./Composer";
import type { GraphiumIndex } from "../navigation/index-file";

const index: GraphiumIndex = {
  version: 6,
  updatedAt: "2026-04-25T10:00:00.000Z",
  notes: [
    {
      noteId: "a",
      title: "Dough hydration log",
      modifiedAt: "2026-04-25T10:00:00.000Z",
      createdAt: "2026-04-25T10:00:00.000Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
      source: "human",
    },
  ],
};

function setup(props: Partial<React.ComponentProps<typeof Composer>> = {}) {
  const onSubmit = vi.fn();
  const onSeeInRecords = vi.fn();
  const onNoteSelect = vi.fn();
  const utils = render(
    <LocaleProvider>
      <Composer
        open
        mode="ask"
        onModeChange={() => {}}
        prompt="zzz-no-such-word"
        onPromptChange={() => {}}
        onSubmit={onSubmit}
        onClose={() => {}}
        noteIndex={index}
        onNoteSelect={onNoteSelect}
        onSeeInRecords={onSeeInRecords}
        canAskAi
        {...props}
      />
    </LocaleProvider>,
  );
  const input = () => utils.container.ownerDocument.querySelector("input") as HTMLInputElement;
  return { ...utils, onSubmit, onSeeInRecords, onNoteSelect, input };
}

afterEach(cleanup);

// jsdom には scrollIntoView が無い（↓ でアクティブ行を見える範囲に入れる処理が呼ぶ）
Element.prototype.scrollIntoView ??= () => {};

describe("Composer: 一致が無いときの Enter は AI に送らない", () => {
  it("「記録で探す」があれば Enter はそちらを開く", () => {
    const { input, onSubmit, onSeeInRecords } = setup();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSeeInRecords).toHaveBeenCalledWith("zzz-no-such-word");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("「記録で探す」も無ければ Enter は何もしない", () => {
    const { input, onSubmit } = setup({ onSeeInRecords: undefined });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("⌘+Enter は AI に送る", () => {
    const { input, onSubmit, onSeeInRecords } = setup();
    fireEvent.keyDown(input(), { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSeeInRecords).not.toHaveBeenCalled();
  });

  it("↓ で AI の行を選んでからの Enter は AI に送る", () => {
    const { input, onSubmit, onSeeInRecords } = setup();
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSeeInRecords).not.toHaveBeenCalled();
  });

  it("一致があれば Enter はこれまでどおり先頭の行を開く", () => {
    const { input, onSubmit, onNoteSelect } = setup({ prompt: "Dough" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onNoteSelect).toHaveBeenCalledWith("a", "human");
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("Composer: 候補が増減しても、選んだ行を保つ", () => {
  const note = (id: string) => ({ ...index.notes[0], noteId: id, title: `Dough ${id}` });
  const withNotes = (ids: string[]): GraphiumIndex => ({ ...index, notes: ids.map(note) });

  /** 言葉は変えずに、候補だけを入れ替えられる形で描く */
  function setupWithNotes(ids: string[], props: Partial<React.ComponentProps<typeof Composer>> = {}) {
    const spies = { onSubmit: vi.fn(), onSeeInRecords: vi.fn(), onNoteSelect: vi.fn() };
    const view = (noteIds: string[]) => (
      <LocaleProvider>
        <Composer
          open
          mode="ask"
          onModeChange={() => {}}
          prompt="Dough"
          onPromptChange={() => {}}
          onClose={() => {}}
          noteIndex={withNotes(noteIds)}
          canAskAi
          {...spies}
          {...props}
        />
      </LocaleProvider>
    );
    const { rerender } = render(view(ids));
    const press = (key: string, times = 1) => {
      for (let i = 0; i < times; i++) fireEvent.keyDown(document.querySelector("input")!, { key });
    };
    return { ...spies, press, setNotes: (...noteIds: string[]) => rerender(view(noteIds)) };
  }

  it("「記録で探す」を選んだあとに候補が減っても、Enter は AI に送らない", () => {
    const { press, setNotes, onSubmit, onSeeInRecords } = setupWithNotes(["a", "b"]);
    press("ArrowDown", 2);
    setNotes("a");
    press("Enter");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onSeeInRecords).toHaveBeenCalledWith("Dough");
  });

  it("選んだノートが消えたら先頭の行に戻り、AI の行には移らない", () => {
    const { press, setNotes, onSubmit, onNoteSelect } = setupWithNotes(["a", "b"], { onSeeInRecords: undefined });
    press("ArrowDown");
    setNotes("a");
    press("Enter");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onNoteSelect).toHaveBeenCalledWith("a", "human");
  });

  it("AI の行を選んだあとに候補が増えても、Enter は AI に送る", () => {
    const { press, setNotes, onSubmit, onNoteSelect } = setupWithNotes(["a"], { onSeeInRecords: undefined });
    press("ArrowDown");
    setNotes("a", "b");
    press("Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onNoteSelect).not.toHaveBeenCalled();
  });

  it("「さらに表示」のあとは、新しく見えた先頭の行に移る", () => {
    const { press, onNoteSelect } = setupWithNotes(Array.from({ length: 10 }, (_, i) => `n${i}`));
    const shown = () => document.querySelector('[role="dialog"]')!.textContent!.match(/Dough n\d/g)!.map((x) => x.slice(6));
    const before = shown();
    expect(before).toHaveLength(8);
    press("ArrowDown", 8); // 見えている 8 件の次が「さらに表示」
    press("Enter");
    expect(onNoteSelect).not.toHaveBeenCalled();
    expect(shown().slice(0, 8)).toEqual(before);
    press("Enter");
    expect(onNoteSelect).toHaveBeenCalledWith(shown()[8], "human");
  });
});
