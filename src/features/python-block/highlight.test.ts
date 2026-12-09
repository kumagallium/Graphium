// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { toCodeTokens } from "./highlight";
import { HighlightedCodeView, HighlightedCodeEditor } from "./HighlightedCode";

describe("toCodeTokens", () => {
  it("fontStyle のビットを斜体・太字にする", () => {
    const lines = toCodeTokens([[{ content: "def", color: "#D32F2F", fontStyle: 2 }, { content: " f", fontStyle: 1 }]]);
    expect(lines[0][0]).toEqual({ content: "def", color: "#D32F2F", italic: undefined, bold: true });
    expect(lines[0][1]).toEqual({ content: " f", color: undefined, italic: true, bold: undefined });
  });
});

describe("HighlightedCode", () => {
  it("読むだけの表示は、色付けの前後で同じ文字を出す（HTML として解釈しない）", async () => {
    const code = 'print("<img src=x onerror=alert(1)>")\nx = 1';
    const { container } = render(createElement(HighlightedCodeView, { code }));
    const pre = container.querySelector('[data-test="python-code-view"]') as HTMLElement;
    expect(pre.textContent).toBe(code);
    await waitFor(() => expect(pre.querySelector("span[style]")).not.toBeNull());
    expect(pre.textContent).toBe(code);
    expect(container.querySelector("img")).toBeNull();
  });

  it("入力欄は textarea の文字を透明にし、後ろの層に同じ文字を出す", () => {
    const { container } = render(
      createElement(HighlightedCodeEditor, { value: "a = 1", onChange: () => {}, ariaLabel: "code" }),
    );
    const ta = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(ta.style.color).toBe("transparent");
    const layer = container.querySelector('[data-test="python-code-layer"]') as HTMLElement;
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.textContent).toBe("a = 1\n");
  });

  it("空のときは placeholder を後ろの層に出す", () => {
    const { container } = render(
      createElement(HighlightedCodeEditor, { value: "", onChange: () => {}, ariaLabel: "code", placeholder: "書く" }),
    );
    expect((container.querySelector('[data-test="python-code-layer"]') as HTMLElement).textContent).toBe("書く\n");
  });
});
