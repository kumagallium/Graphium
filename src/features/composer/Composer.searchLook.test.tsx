// @vitest-environment jsdom
// ⌘K の箱の見え方（検索の箱）を確かめる
// - AI が使えるときも、印は虫眼鏡・プレースホルダは検索の文言・ヒントは「で AI に質問」
// - 範囲のチップはヒント行でなく「AI に質問」の行のすぐ下に出る（言葉があるときだけ）
// - AI が使えないとき（検索専用）は AI 関連の表示が出ない

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "@/i18n";
import { Composer } from "./Composer";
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

function setup(props: { prompt?: string; canAskAi?: boolean; citationCount?: number }) {
  const utils = render(
    <LocaleProvider>
      <Composer
        open
        mode="ask"
        prompt={props.prompt ?? ""}
        onPromptChange={() => {}}
        onSubmit={() => {}}
        onClose={() => {}}
        noteIndex={index}
        onNoteSelect={() => {}}
        canAskAi={props.canAskAi ?? true}
        citationCount={props.citationCount}
      />
    </LocaleProvider>,
  );
  const body = document.body;
  return {
    ...utils,
    input: () => body.querySelector("input") as HTMLInputElement,
    scope: () => body.querySelector('[data-testid="composer-ask-ai-scope"]'),
    icon: () => body.querySelector("svg.lucide-search, svg.lucide-bot"),
  };
}

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

describe("Composer の検索の箱", () => {
  it("空のとき: 虫眼鏡・検索のプレースホルダ・「で AI に質問」・チップなし", () => {
    const s = setup({});
    expect(s.icon()?.classList.contains("lucide-search")).toBe(true);
    expect(s.input().placeholder).toContain("検索");
    expect(s.input().placeholder).not.toContain("AI");
    expect(document.body.textContent).toContain("で AI に質問");
    expect(s.scope()).toBeNull();
    expect(document.body.textContent).not.toContain("渡す範囲");
  });

  it("言葉ありのとき: AI の行の直後に範囲のチップが出て、ボタンの外にある", () => {
    const s = setup({ prompt: "吸水率" });
    const scope = s.scope();
    expect(scope).not.toBeNull();
    expect(scope?.textContent).toContain("AI が見る範囲");
    const prev = scope?.previousElementSibling;
    expect(prev?.tagName).toBe("BUTTON");
    expect(prev?.textContent).toContain("✨");
    expect(scope?.closest("button")).toBeNull();
  });

  it("引用つきで空のとき: AI に頼むメニューの下に範囲のチップが出る", () => {
    // verb は言葉が空のまま AI に送る。AI の行が無いので、ここで範囲を選べないと既定のままになる
    setup({ citationCount: 1 });
    const scope = document.body.querySelector('[data-testid="composer-verb-scope"]');
    expect(scope).not.toBeNull();
    expect(scope?.textContent).toContain("AI が見る範囲");
  });

  it("検索専用（canAskAi=false）: AI の文言もチップも出ない", () => {
    const s = setup({ prompt: "吸水率", canAskAi: false });
    expect(s.icon()?.classList.contains("lucide-search")).toBe(true);
    expect(s.scope()).toBeNull();
    expect(document.body.textContent).not.toContain("で AI に質問");
  });
});
