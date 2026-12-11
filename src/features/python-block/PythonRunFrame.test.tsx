// @vitest-environment jsdom
// 枠の決め事: sandbox 属性・ready の送信元・code を 1 回だけ渡す・別の送信元／token 違いの結果は受けない・5 秒で説明

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { SANDBOX_READY_TYPE } from "../mcp-apps/sandbox";
import { PythonRunFrame } from "./PythonRunFrame";
import { PYTHON_READY_TIMEOUT_MS, PYTHON_RESULT_TYPE, PYTHON_RUN_TYPE, PYTHON_STATUS_TYPE } from "./python";

const TOKEN = "tok-xyz";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function mount() {
  const cb = { onPhase: vi.fn(), onResult: vi.fn(), onProblem: vi.fn() };
  const r = render(<PythonRunFrame code="print(1)" {...cb} />);
  const iframe = r.container.querySelector("iframe") as HTMLIFrameElement;
  const post = vi.spyOn(iframe.contentWindow as Window, "postMessage");
  return { ...r, iframe, post, ...cb };
}

function sendFrom(source: Window | null, data: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { source, data }));
  });
}

describe("PythonRunFrame", () => {
  it("枠は隔離ページ・sandbox は allow-scripts だけ・no-referrer・allow 属性なし", () => {
    const { iframe } = mount();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.hasAttribute("allow")).toBe(false);
    expect(iframe.getAttribute("src")).toBe("/python-sandbox");
  });

  it("この枠の ready で code を 1 回だけ渡す。別の window の ready では渡さない", () => {
    const { iframe, post } = mount();
    sendFrom(window, { type: SANDBOX_READY_TYPE, token: TOKEN });
    expect(post).not.toHaveBeenCalled();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    expect(post).toHaveBeenCalledWith({ type: PYTHON_RUN_TYPE, code: "print(1)" }, "*");
  });

  it("結果は 1 つの枠につき 1 回だけ受ける（2 回目以降は捨てる）", () => {
    const { iframe, onResult } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    sendFrom(iframe.contentWindow, { type: PYTHON_RESULT_TYPE, token: TOKEN, stdout: "first", stderr: "", images: [] });
    sendFrom(iframe.contentWindow, { type: PYTHON_RESULT_TYPE, token: TOKEN, stdout: "second", stderr: "", images: [] });
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0][0].stdout).toBe("first");
  });

  it("2 回目の ready は code を渡さず navigated にする", () => {
    const { iframe, post, onProblem } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    expect(post).toHaveBeenCalledTimes(1);
    expect(onProblem).toHaveBeenCalledWith("navigated");
  });

  it("結果と進行は、この枠から・token が合うものだけ受ける（別の送信元・token 違いは捨てる）", () => {
    const { iframe, onResult, onPhase } = mount();
    sendFrom(iframe.contentWindow, { type: SANDBOX_READY_TYPE, token: TOKEN });
    const result = { type: PYTHON_RESULT_TYPE, token: TOKEN, stdout: "10", stderr: "", images: [] };
    sendFrom(window, result);
    sendFrom(null, result);
    sendFrom(iframe.contentWindow, { ...result, token: "forged" });
    sendFrom(iframe.contentWindow, { type: PYTHON_STATUS_TYPE, token: "forged", phase: "running" });
    expect(onResult).not.toHaveBeenCalled();
    expect(onPhase).not.toHaveBeenCalled();
    sendFrom(iframe.contentWindow, { type: PYTHON_STATUS_TYPE, token: TOKEN, phase: "running" });
    expect(onPhase).toHaveBeenCalledWith("running");
    sendFrom(iframe.contentWindow, result);
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult.mock.calls[0][0]).toMatchObject({ stdout: "10", images: [] });
  });

  it("ready の前の結果は受けない", () => {
    const { iframe, onResult } = mount();
    sendFrom(iframe.contentWindow, { type: PYTHON_RESULT_TYPE, token: TOKEN, stdout: "x", stderr: "", images: [] });
    expect(onResult).not.toHaveBeenCalled();
  });

  it("ready が 5 秒来なければ unreachable", () => {
    const { onProblem } = mount();
    act(() => {
      vi.advanceTimersByTime(PYTHON_READY_TIMEOUT_MS + 10);
    });
    expect(onProblem).toHaveBeenCalledWith("unreachable");
  });
});
