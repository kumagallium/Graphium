// @vitest-environment jsdom
// 枠の決め事: sandbox 属性・ready の送信元・HTML を 1 回だけ渡す門・2 回目の ready・時間切れ・止める

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SANDBOX_HTML_TYPE, SANDBOX_READY_TYPE } from "../mcp-apps/sandbox";
import { SANDBOX_ALIVE_TYPE, FRAME_ALIVE_TIMEOUT_MS } from "../mcp-apps/frame-watch";
import { HtmlPreviewFrame } from "./HtmlPreviewFrame";

const TOKEN = "tok-123";
import { HTML_PREVIEW_READY_TIMEOUT_MS } from "./html-preview";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function mount(html = "<p>hi</p>", onStop = vi.fn()) {
  const r = render(
    <LocaleProvider>
      <HtmlPreviewFrame html={html} onStop={onStop} />
    </LocaleProvider>,
  );
  const iframe = r.container.querySelector("iframe") as HTMLIFrameElement;
  const post = vi.spyOn(iframe.contentWindow as Window, "postMessage");
  return { ...r, iframe, post, onStop };
}

function sendFrom(source: Window | null, data: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { source, data }));
  });
}

describe("HtmlPreviewFrame", () => {
  it("隔離ページ・sandbox は allow-scripts と allow-forms だけ・no-referrer・allow 属性なし・許可先なし", () => {
    const { iframe } = mount();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.hasAttribute("allow")).toBe(false);
    // 許可先を渡さない（クエリなし）
    expect(iframe.getAttribute("src")).toBe("/mcp-app-sandbox");
  });

  it("この枠からの ready で HTML を 1 回だけ渡す", () => {
    const { iframe, post } = mount("<p>hello</p>");
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: SANDBOX_HTML_TYPE, html: "<p>hello</p>" }, "*");
  });

  it("ほかの window からの ready・ほかの種類のメッセージは受けない", () => {
    const { iframe, post } = mount();
    sendFrom(window, { type: SANDBOX_READY_TYPE, token: TOKEN });
    sendFrom(null, { type: SANDBOX_READY_TYPE, token: TOKEN });
    sendFrom(iframe.contentWindow, { type: "graphium:something-else" });
    sendFrom(iframe.contentWindow, { type: "ui/initialize", id: 1 });
    sendFrom(iframe.contentWindow, "ready");
    expect(post).not.toHaveBeenCalled();
  });

  it("2 回目の ready は自分で遷移した印。HTML は渡さず、閉じて 1 行の説明を出す", () => {
    const { iframe, post, container } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    expect(post).toHaveBeenCalledTimes(1);
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector('[data-test="html-preview-notice"]')?.textContent).toContain("moved its own frame");
  });

  it("ready が 5 秒来なければ「隔離ページに届かない」の 1 行にする", () => {
    const { container } = mount();
    act(() => { vi.advanceTimersByTime(HTML_PREVIEW_READY_TIMEOUT_MS - 1); });
    expect(container.querySelector("iframe")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(2); });
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector('[data-test="html-preview-notice"]')?.textContent).toContain("isolated page");
  });

  it("ready が来たあとは時間切れの説明にならない", () => {
    const { iframe, container } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    for (let i = 0; i < 10; i++) {
      sendFrom(iframe.contentWindow, { type: SANDBOX_ALIVE_TYPE, token: TOKEN });
      act(() => { vi.advanceTimersByTime(HTML_PREVIEW_READY_TIMEOUT_MS / 5); });
    }
    expect(container.querySelector("iframe")).not.toBeNull();
  });

  it("下の行に「データは渡していません」の印（全文はツールチップ）と「閉じる」。閉じると onStop", () => {
    const { container, getByText, onStop } = mount();
    const note = container.querySelector('[data-test="html-preview-no-network"]') as HTMLElement;
    expect(note.textContent).toContain("None of your data is passed");
    expect(note.getAttribute("data-tooltip-usage")).toContain("External loading and most network access are blocked.");
    fireEvent.click(getByText("Close"));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("高さは初期 360px・縦に伸縮できる（120〜2400px）。自動で合わせない", () => {
    const { container } = mount();
    const wrapper = container.querySelector('[data-test="html-preview-frame"] > div') as HTMLElement;
    expect(wrapper.style.height).toBe("360px");
    expect(wrapper.style.minHeight).toBe("120px");
    expect(wrapper.style.maxHeight).toBe("2400px");
    expect(wrapper.style.resize).toBe("vertical");
  });

  it("枠が外部のページへ遷移して、生きている印が途切れたら閉じて 1 行の説明を出す", () => {
    const { iframe, container } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    // 最初の印の直後に途切れる（location.href で外部へ移った枠）
    sendFrom(iframe.contentWindow, { type: SANDBOX_ALIVE_TYPE, token: TOKEN });
    act(() => { vi.advanceTimersByTime(FRAME_ALIVE_TIMEOUT_MS + 2000); });
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector('[data-test="html-preview-notice"]')?.textContent).toContain("moved its own frame");
  });

  it("印が続く間は閉じない。別の token の印・ほかの送信元の印は数えない", () => {
    const { iframe, container } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    for (let i = 0; i < 10; i++) {
      sendFrom(iframe.contentWindow, { type: SANDBOX_ALIVE_TYPE, token: TOKEN });
      act(() => { vi.advanceTimersByTime(2000); });
    }
    expect(container.querySelector("iframe")).not.toBeNull();
    // 偽の印だけが来る枠（別の token / 別の送信元）は閉じる
    cleanup();
    const m = mount();
    sendFrom(m.iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    for (let i = 0; i < 10; i++) {
      sendFrom(m.iframe.contentWindow, { type: SANDBOX_ALIVE_TYPE, token: "forged" });
      sendFrom(window, { type: SANDBOX_ALIVE_TYPE, token: TOKEN });
      act(() => { vi.advanceTimersByTime(2000); });
    }
    expect(m.container.querySelector("iframe")).toBeNull();
  });

  it("HTML を渡したあとに load が 3 回目以降に来たら（遷移・書き直し）閉じる。2 回までは普通", () => {
    const { iframe, container } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    act(() => { fireEvent.load(iframe); fireEvent.load(iframe); });
    expect(container.querySelector("iframe")).not.toBeNull();
    act(() => { fireEvent.load(iframe); });
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("生きている印（token）を持たない隔離ページには HTML を渡さない", () => {
    const { iframe, post, container } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE });
    expect(post).not.toHaveBeenCalled();
    expect(container.querySelector("iframe")).toBeNull();
  });
});
