// @vitest-environment jsdom
// チャットの回答の中の Mermaid（言語が mermaid のコードブロックだけが対象）のテスト

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { __resetMermaidRenderForTest } from "../../lib/mermaid-render";
import { ChatBubble } from "../ai-assistant/panel";
import { firstHeadingOf, isMermaidClassName, mermaidSourceFromPreChildren } from "./chat-mermaid";
import { createElement } from "react";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>';

beforeEach(() => {
  __resetMermaidRenderForTest(async () => ({ initialize: () => {}, render: async () => ({ svg: SVG }) }));
});
afterEach(cleanup);

function bubble(role: "assistant" | "user", content: string, extra: Record<string, unknown> = {}) {
  return render(
    <LocaleProvider>
      <ChatBubble message={{ role, content, timestamp: "2026-12-03T00:00:00Z" }} {...extra} />
    </LocaleProvider>,
  );
}

const ANSWER = "## 流れ\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n```js\nconst a = 1;\n```";

describe("対象の判定", () => {
  it("language-mermaid だけ", () => {
    expect(isMermaidClassName("language-mermaid")).toBe(true);
    expect(isMermaidClassName("language-js")).toBe(false);
    expect(isMermaidClassName("language-mermaidx")).toBe(false);
    expect(isMermaidClassName(undefined)).toBe(false);
  });

  it("pre の子から文を取り出す（mermaid 以外は null）", () => {
    const code = (cls: string, text: string) => createElement("code", { className: cls }, text);
    expect(mermaidSourceFromPreChildren(code("language-mermaid", "a\n"))).toBe("a");
    expect(mermaidSourceFromPreChildren(code("language-js", "a"))).toBeNull();
    expect(mermaidSourceFromPreChildren(createElement("code", {}, "a"))).toBeNull();
  });

  it("最初の見出し（コードブロックの中の # は見ない）", () => {
    expect(firstHeadingOf("前置き\n## 流れ図\n本文")).toBe("流れ図");
    expect(firstHeadingOf("```\n# コメント\n```\n本文")).toBeNull();
    expect(firstHeadingOf("見出しなし")).toBeNull();
  });
});

describe("ChatBubble の Mermaid", () => {
  it("書き終わった回答の mermaid のコードブロックを <img> の図にする（ほかの言語はコードのまま）", async () => {
    const { container } = bubble("assistant", ANSWER);
    await waitFor(() => expect(container.querySelector('img[data-test="mermaid-image"]')).not.toBeNull());
    const img = container.querySelector<HTMLImageElement>('img[data-test="mermaid-image"]')!;
    expect(img.src.startsWith("data:image/svg+xml")).toBe(true);
    // SVG を DOM に差し込んでいない
    expect(container.querySelector("svg:not([class*=lucide])")).toBeNull();
    // js のコードはそのまま
    expect(container.textContent).toContain("const a = 1;");
  });

  it("ストリーミング中はコードのまま", async () => {
    const { container } = bubble("assistant", ANSWER, { streaming: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("flowchart TD");
  });

  it("ユーザーの発言の mermaid は図にしない", async () => {
    const { container } = bubble("user", "```mermaid\nflowchart TD\n  A --> B\n```");
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("flowchart TD");
  });

  it("図とコードを切り替えられる（初期は図）", async () => {
    const { container, getByText } = bubble("assistant", ANSWER);
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
    fireEvent.click(getByText("Show code"));
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('[data-test="chat-mermaid-code"]')?.textContent).toContain("A --> B");
    fireEvent.click(getByText("Show diagram"));
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("描けなかったらコードのままにして小さくエラーを出す", async () => {
    __resetMermaidRenderForTest(async () => ({
      initialize: () => {},
      render: async () => { throw new Error("Parse error"); },
    }));
    const { container } = bubble("assistant", ANSWER);
    await waitFor(() => expect(container.querySelector('[data-test="chat-mermaid-failed"]')).not.toBeNull());
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("A --> B");
  });

  it("「図をノートに残す」は渡したときだけ。押すと文と見出しを渡し、「Kept」にする", async () => {
    const withoutKeep = bubble("assistant", ANSWER);
    await waitFor(() => expect(withoutKeep.container.querySelector("img")).not.toBeNull());
    expect(withoutKeep.queryByText("Keep diagram in note")).toBeNull();
    cleanup();

    const onKeepDiagram = vi.fn(async () => {});
    const { container, getByText } = bubble("assistant", ANSWER, { onKeepDiagram });
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
    fireEvent.click(getByText("Keep diagram in note"));
    await waitFor(() => expect(getByText("Kept")).toBeTruthy());
    expect(onKeepDiagram).toHaveBeenCalledWith("flowchart TD\n  A --> B", "流れ");
  });
});
