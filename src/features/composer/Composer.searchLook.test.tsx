// @vitest-environment jsdom
// ⌘K の箱の見え方（検索の箱）を確かめる
// - 言葉が空のとき: 虫眼鏡・検索のプレースホルダ・最近のノートだけ。範囲チップ・AI の行は出ない
// - 言葉があるとき: AI の行と、そのすぐ下に範囲の 3 択が出る。選択中のノート行にだけ操作のヒント
// - 検索専用（canAskAi=false）: AI の行が出ない

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, render, fireEvent } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "@/i18n";
import { Composer } from "./Composer";
import { DEFAULT_GROUNDING_SCOPE } from "../../lib/grounding-scope";
import type { GraphiumIndex } from "../navigation/index-file";

const index: GraphiumIndex = {
  version: 6,
  updatedAt: "2026-12-18T10:00:00.000Z",
  notes: [
    {
      noteId: "a",
      title: "全粒粉 30% の吸水率メモ",
      modifiedAt: "2026-12-18T10:00:00.000Z",
      createdAt: "2026-12-18T10:00:00.000Z",
      headings: [],
      labels: [],
      outgoingLinks: [],
      source: "human",
    },
  ],
};

function setup(props: { prompt?: string; canAskAi?: boolean; onSubmit?: () => void }) {
  const utils = render(
    <LocaleProvider>
      <Composer
        open
        mode="ask"
        prompt={props.prompt ?? ""}
        onPromptChange={() => {}}
        onSubmit={props.onSubmit ?? (() => {})}
        onClose={() => {}}
        noteIndex={index}
        onNoteSelect={() => {}}
        canAskAi={props.canAskAi ?? true}
        hasOpenNote
      />
    </LocaleProvider>,
  );
  const body = document.body;
  return {
    ...utils,
    input: () => body.querySelector("input") as HTMLInputElement,
    icon: () => body.querySelector("svg.lucide-search, svg.lucide-bot"),
    text: () => body.textContent ?? "",
  };
}

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

describe("Composer の検索の箱", () => {
  it("空のとき: 虫眼鏡・検索のプレースホルダ・最近のノートだけ（範囲チップ・AI の行は出ない）", () => {
    const s = setup({});
    expect(s.icon()?.classList.contains("lucide-search")).toBe(true);
    expect(s.input().placeholder).toContain("検索");
    expect(s.input().placeholder).not.toContain("AI");
    expect(s.text()).toContain("全粒粉 30% の吸水率メモ");
    expect(document.body.querySelector("[data-testid='composer-ask-ai-scope']")).toBeNull();
    expect(s.text()).not.toContain("Graphium の記録");
    expect(document.body.querySelector("[data-testid='composer-ask-ai-icon']")).toBeNull();
  });

  it("言葉ありのとき: AI の行の下に範囲の 3 択（Web・ナレッジ・このノート）が出る。ラベルは付けない", () => {
    const s = setup({ prompt: "吸水率" });
    expect(document.body.querySelector("[data-testid='composer-ask-ai-icon']")).not.toBeNull();
    const chip = document.body.querySelector("[data-testid='composer-ask-ai-scope']");
    expect(chip).not.toBeNull();
    expect(chip?.textContent).toContain("Web");
    expect(chip?.textContent).toContain("Graphium の記録");
    expect(chip?.textContent).toContain("このノート");
    expect(s.text()).not.toContain("AI が見る範囲");
  });

  it("範囲を選ぶと、送る scope が変わる", () => {
    const onSubmit = vi.fn();
    const s = setup({ prompt: "吸水率", onSubmit });
    const web = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Web",
    ) as HTMLButtonElement;
    fireEvent.click(web);
    fireEvent.keyDown(s.input(), { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "吸水率", scope: "external" }),
    );
  });

  it("選んでいなければ既定の範囲で送る", () => {
    const onSubmit = vi.fn();
    const s = setup({ prompt: "吸水率", onSubmit });
    fireEvent.keyDown(s.input(), { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "吸水率", scope: DEFAULT_GROUNDING_SCOPE }),
    );
  });

  it("選択中のノート行にだけ操作のヒントが出る", () => {
    setup({ prompt: "吸水率" });
    const hints = document.body.querySelectorAll("[data-testid='composer-note-key-hint']");
    expect(hints.length).toBe(1);
    expect(hints[0].textContent).toContain("↵");
  });

  it("検索専用（canAskAi=false）: AI の行が出ない", () => {
    const s = setup({ prompt: "吸水率", canAskAi: false });
    expect(s.icon()?.classList.contains("lucide-search")).toBe(true);
    expect(document.body.querySelector("[data-testid='composer-ask-ai-icon']")).toBeNull();
  });
});
