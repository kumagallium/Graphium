// @vitest-environment jsdom
// 「実行して見る」: 押したときだけ枠を出す・枠を開けない環境と大きすぎる HTML は 1 行だけ・内容が変わったら止める

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";

const platform = vi.hoisted(() => ({ show: true }));
vi.mock("../mcp-apps/sandbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mcp-apps/sandbox")>()),
  canShowAppPanels: () => platform.show,
}));

import { HtmlPreviewRunner } from "./HtmlPreviewRunner";
import { HTML_PREVIEW_MAX_CHARS } from "./html-preview";

beforeEach(() => { platform.show = true; });
afterEach(cleanup);

const mount = (html: string) =>
  render(
    <LocaleProvider>
      <HtmlPreviewRunner html={html}>
        <pre>code</pre>
      </HtmlPreviewRunner>
    </LocaleProvider>,
  );

describe("HtmlPreviewRunner", () => {
  it("自動では動かさない（枠なし・ボタンだけ）。押したときだけ枠を出し、閉じるとコードに戻る", () => {
    const { container, getByText } = mount("<p>x</p>");
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.textContent).toContain("code");
    fireEvent.click(getByText("Run and view"));
    expect(container.querySelector("iframe")).not.toBeNull();
    // コードは出したまま
    expect(container.textContent).toContain("code");
    fireEvent.click(getByText("Close"));
    expect(container.querySelector("iframe")).toBeNull();
    expect(getByText("Run and view")).toBeTruthy();
  });

  it("枠を開けない環境（canShowAppPanels が false）では、ボタンの代わりに 1 行の説明", () => {
    platform.show = false;
    const { container, queryByText } = mount("<p>x</p>");
    expect(queryByText("Run and view")).toBeNull();
    expect(container.textContent).toContain("cannot be run in this version of the app");
  });

  it("大きすぎる HTML は動かさず 1 行", () => {
    const { container, queryByText } = mount("a".repeat(HTML_PREVIEW_MAX_CHARS + 1));
    expect(queryByText("Run and view")).toBeNull();
    expect(container.textContent).toContain("too large");
  });

  it("大きさの判定は差し込み前の HTML（html）で行う。frameHtml が上限を超えても動かせる", () => {
    const { queryByText, container } = render(
      <LocaleProvider>
        <HtmlPreviewRunner html={"a".repeat(HTML_PREVIEW_MAX_CHARS)} frameHtml={"a".repeat(HTML_PREVIEW_MAX_CHARS + 5000)} />
      </LocaleProvider>,
    );
    expect(queryByText("Run and view")).not.toBeNull();
    expect(container.textContent).not.toContain("too large");
  });

  it("HTML が変わったら止める（押さずに新しい内容を動かさない）", () => {
    const { container, getByText, rerender } = mount("<p>a</p>");
    fireEvent.click(getByText("Run and view"));
    expect(container.querySelector("iframe")).not.toBeNull();
    rerender(
      <LocaleProvider>
        <HtmlPreviewRunner html="<p>b</p>">
          <pre>code</pre>
        </HtmlPreviewRunner>
      </LocaleProvider>,
    );
    expect(container.querySelector("iframe")).toBeNull();
  });
});
