// @vitest-environment jsdom
// ⌘K の箱を開き直したときの操作

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "@/i18n";
import { Composer } from "./Composer";
import type { GraphiumIndex } from "../navigation/index-file";

afterEach(cleanup);

const note = (noteId: string, title: string) => ({
  noteId,
  title,
  modifiedAt: "2026-12-18T10:00:00.000Z",
  createdAt: "2026-12-18T10:00:00.000Z",
  headings: [],
  labels: [],
  outgoingLinks: [],
  source: "human" as const,
});
const index: GraphiumIndex = {
  version: 6,
  updatedAt: "2026-12-18T10:00:00.000Z",
  notes: [note("a", "吸水率メモ A"), note("b", "吸水率メモ B")],
};

const box = (open: boolean, prompt: string) => (
  <LocaleProvider>
    <Composer
      open={open}
      mode="ask"
      prompt={prompt}
      onPromptChange={() => {}}
      onSubmit={() => {}}
      onClose={() => {}}
      noteIndex={index}
      onNoteSelect={() => {}}
      canAskAi={false}
    />
  </LocaleProvider>
);

describe("⌘K の箱", () => {
  it("開き直すと前の言葉が全部選ばれている（打てば置き換わる）", () => {
    const { rerender } = render(box(false, "吸水率"));
    rerender(box(true, "吸水率"));
    const input = document.body.querySelector("input") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("吸水率".length);
  });

  it("止まったポインタの下に行が出ただけでは選択が移らず、動かすと移る", () => {
    render(box(true, "吸水率"));
    const active = () => document.body.querySelector('[data-composer-active="true"]')?.textContent ?? "";
    const before = active();
    // 選ばれていない側のノートの行
    const otherTitle = before.includes("吸水率メモ A") ? "吸水率メモ B" : "吸水率メモ A";
    const other = Array.from(document.body.querySelectorAll("button")).find((el) =>
      el.textContent?.includes(otherTitle),
    )!;
    fireEvent.mouseEnter(other);
    fireEvent.mouseOver(other);
    expect(active()).toBe(before);
    fireEvent.mouseMove(other);
    expect(active()).toContain(otherTitle);
  });
});
