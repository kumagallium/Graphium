// @vitest-environment jsdom
// 回答に残った番号引用「（#4）」が、その回答の番号表にあるものだけリンクになることのテスト。

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { rememberAnswerCitations } from "./answer-citations";
import { parseNumberedSources } from "./citation-normalize";
import { ChatBubble, type SourceLinkHandlers } from "./panel";

afterEach(cleanup);

const content = "知見（#4）と原則（#9）を使いました。";
const bubble = (sourceLinks: SourceLinkHandlers, text = content) =>
  render(
    <LocaleProvider>
      <ChatBubble message={{ role: "assistant", content: text, timestamp: "2026-01-01T00:00:00Z" }} sourceLinks={sourceLinks} />
    </LocaleProvider>,
  ).container;
const links = (el: HTMLElement) => [...el.querySelectorAll("button")].filter((b) => b.textContent?.startsWith("#"));

describe("回答の番号引用", () => {
  it("番号表で解決できる番号だけリンクにし、押すと開く", () => {
    const onOpenWiki = vi.fn();
    rememberAnswerCitations(content, parseNumberedSources('[#4 | Claim | "水分が多い"]').numberToTitle);
    const el = bubble({ titleToRef: new Map([["水分が多い", "wiki-4"]]), onOpenWiki });
    expect(links(el).map((b) => b.textContent)).toEqual(["#4"]);
    expect(el.textContent).toContain("知見（#4）と原則（#9）");
    fireEvent.click(links(el)[0]);
    expect(onOpenWiki).toHaveBeenCalledWith("wiki-4");
  });

  it("番号表を控えていない回答は文字のまま", () => {
    const el = bubble({ titleToRef: new Map([["水分が多い", "wiki-4"]]), onOpenWiki: vi.fn() }, "別の回答（#4）");
    expect(links(el)).toEqual([]);
    expect(el.textContent).toContain("別の回答（#4）");
  });
});
