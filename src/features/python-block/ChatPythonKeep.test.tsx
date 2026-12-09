// @vitest-environment jsdom
// チャットの ```python の「Python ブロックとしてノートに入れる」: 閉じた囲みだけ・入れても動かさない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { buildMarkdownComponents } from "../ai-assistant/panel";
import ReactMarkdown from "react-markdown";

afterEach(cleanup);

function show(md: string, opts: { keep?: (c: string) => Promise<void>; closed?: boolean } = {}) {
  const components = buildMarkdownComponents(undefined, {
    onKeepPython: opts.keep,
    isPythonClosed: () => opts.closed ?? true,
  });
  return render(
    <LocaleProvider>
      <ReactMarkdown components={components}>{md}</ReactMarkdown>
    </LocaleProvider>,
  );
}

describe("チャットの ```python", () => {
  it("py / python のコードに「入れる」が出て、押すとコードだけが渡る（枠は作らない）", async () => {
    const keep = vi.fn(async () => {});
    const { container, getByText } = show("```py\nprint(1)\n```", { keep });
    fireEvent.click(container.querySelector('[data-test="python-chat-keep"]')!);
    await waitFor(() => expect(keep).toHaveBeenCalledWith("print(1)"));
    await waitFor(() => expect(getByText(/not run|実行はしていません/)).toBeTruthy());
    expect(container.querySelector("iframe")).toBeNull();
  });
  it("書いている途中（閉じていない）・渡し口なし・別の言語・空では出さない", () => {
    const keep = vi.fn(async () => {});
    expect(show("```python\nprint(1)\n", { keep, closed: false }).container.querySelector('[data-test="python-chat-keep"]')).toBeNull();
    cleanup();
    expect(show("```python\nprint(1)\n```").container.querySelector('[data-test="python-chat-keep"]')).toBeNull();
    cleanup();
    expect(show("```js\nx\n```", { keep }).container.querySelector('[data-test="python-chat-keep"]')).toBeNull();
    cleanup();
    expect(show("```python\n  \n```", { keep }).container.querySelector('[data-test="python-chat-keep"]')).toBeNull();
  });
  it("入れるのに失敗したら知らせ、押し直せる", async () => {
    const keep = vi.fn(async () => { throw new Error("x"); });
    const { container } = show("```python\nprint(1)\n```", { keep });
    fireEvent.click(container.querySelector('[data-test="python-chat-keep"]')!);
    await waitFor(() => expect(container.querySelector('[role="alert"]')).toBeTruthy());
    expect(container.querySelector('[data-test="python-chat-keep"]')).toBeTruthy();
  });
});
