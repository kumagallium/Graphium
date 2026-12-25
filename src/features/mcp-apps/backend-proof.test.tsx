// @vitest-environment jsdom
// デスクトップ版: 3001 の相手が自分の sidecar だと確かめられない間は、隔離枠を出さず、何も渡さない

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

vi.mock("@modelcontextprotocol/ext-apps/app-bridge", () => ({
  AppBridge: class {
    connect = async () => {};
    close = async () => {};
    sendToolInput = async () => {};
    sendToolResult = async () => {};
    teardownResource = async () => {};
    sendHostContextChange = async () => {};
  },
  PostMessageTransport: class {},
}));
vi.mock("../ai-assistant/api", () => ({
  callMcpAppTool: vi.fn(),
  confirmToolWithDialog: vi.fn(),
  fetchMcpAppResource: vi.fn(),
  McpAppApiError: class extends Error {},
}));
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => [], isPanelOriginEnabled: () => true }));
vi.mock("../../lib/external-link", () => ({ openExternalUrl: vi.fn() }));
vi.mock("../../lib/shortcut-label", () => ({ isMacLike: () => true }));

const env = vi.hoisted(() => ({ tauri: true, token: "tok" as string | null, asked: 0, hold: false }));
vi.mock("../../lib/platform", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform")>()),
  isTauri: () => env.tauri,
}));
vi.mock("../../lib/api-auth-fetch", async (orig) => ({
  ...(await orig<typeof import("../../lib/api-auth-fetch")>()),
  getVerifiedTauriApiToken: async () => {
    env.asked++;
    if (env.hold) return new Promise<string | null>(() => {});
    return env.token;
  },
}));
vi.mock("../../lib/sidecar", () => ({
  getSidecarState: () => ({ status: "failed" }),
  subscribeSidecarState: () => () => {},
}));

import { LocaleProvider } from "../../i18n";
import { HtmlPreviewFrame } from "../html-preview/HtmlPreviewFrame";
import { PythonRunFrame } from "../python-block/PythonRunFrame";
import { McpAppPanel } from "./McpAppPanel";
import { BACKEND_PROOF_RETRY_DELAYS_MS } from "./backend-proof";
import { SANDBOX_HTML_TYPE, SANDBOX_READY_TYPE } from "./sandbox";

const PANEL: any = { server: "srv", tool: "t", resourceUri: "ui://x", input: {} };

const FRAMES = [
  {
    name: "自作の HTML のパネル",
    el: () => <McpAppPanel panel={PANEL} fill htmlSource={{ html: "<p>secret</p>" }} />,
    failedText: "Couldn't reach",
  },
  {
    name: "HTML のプレビュー",
    el: () => <HtmlPreviewFrame html="<p>secret</p>" onStop={() => {}} />,
    failedText: "Could not reach the isolated page",
  },
];

/** 確かめ直しの回数を使い切るまで時計を進める（先に vi.useFakeTimers()） */
async function exhaustRetries() {
  await act(async () => {});
  for (const ms of BACKEND_PROOF_RETRY_DELAYS_MS) await act(() => vi.advanceTimersByTimeAsync(ms));
}

/** 画面に居る枠すべてに、隔離ページのふりをした ready を流し、何が渡ったかを返す */
function sendReadyToAll(container: HTMLElement) {
  const sent: unknown[] = [];
  for (const iframe of container.querySelectorAll("iframe")) {
    const win = iframe.contentWindow!;
    vi.spyOn(win, "postMessage").mockImplementation(((m: unknown) => void sent.push(m)) as typeof win.postMessage);
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: win, data: { type: SANDBOX_READY_TYPE, token: "t" } }));
    });
  }
  return sent;
}

const mount = (el: React.ReactElement) => render(<LocaleProvider>{el}</LocaleProvider>);

beforeEach(() => {
  env.tauri = true;
  env.token = "tok";
  env.asked = 0;
  env.hold = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(FRAMES)("$name", ({ el, failedText }) => {
  it("デスクトップ版で証明が通らなければ、枠を出さず HTML も渡さず、接続できない 1 行を出す", async () => {
    env.token = null;
    vi.useFakeTimers();
    const r = mount(el());
    await exhaustRetries();
    expect(r.container.querySelector("iframe")).toBeNull();
    expect(sendReadyToAll(r.container)).toEqual([]);
    expect(r.container.textContent).toContain(failedText);
    expect(env.asked).toBe(BACKEND_PROOF_RETRY_DELAYS_MS.length + 1);
  });

  it("一度だけ確かめに失敗しても、確かめ直して通れば枠を出す", async () => {
    env.token = null;
    vi.useFakeTimers();
    const r = mount(el());
    await act(async () => {});
    expect(r.container.querySelector("iframe")).toBeNull();
    expect(r.container.textContent).not.toContain(failedText);
    env.token = "tok";
    await act(() => vi.advanceTimersByTimeAsync(BACKEND_PROOF_RETRY_DELAYS_MS[0]));
    expect(sendReadyToAll(r.container)).toEqual([expect.objectContaining({ type: SANDBOX_HTML_TYPE })]);
  });

  it("デスクトップ版で確かめている間は枠を出さない。通ったら今までどおり HTML を渡す", async () => {
    const r = mount(el());
    expect(r.container.querySelector("iframe")).toBeNull();
    await act(async () => {});
    expect(sendReadyToAll(r.container)).toEqual([expect.objectContaining({ type: SANDBOX_HTML_TYPE })]);
  });

  it("Web 版は確認せず、最初の描画から枠を出す", () => {
    env.tauri = false;
    env.token = null;
    const r = mount(el());
    expect(r.container.querySelector("iframe")).toBeTruthy();
    expect(env.asked).toBe(0);
  });
});

describe("確かめている間の見た目", () => {
  it("パネルは枠のぶんの高さを保つ", async () => {
    env.hold = true;
    const r = mount(<McpAppPanel panel={PANEL} fill htmlSource={{ html: "<p>secret</p>" }} />);
    await act(async () => {});
    const wait = r.container.querySelector<HTMLElement>('[data-test="mcp-app-proof-wait"]');
    expect(parseInt(wait!.style.height, 10)).toBeGreaterThan(0);
    expect(r.container.querySelector("iframe")).toBeNull();
  });
});

describe("Python の実行枠", () => {
  const frame = (onProblem: () => void) => (
    <PythonRunFrame code="print(1)" onPhase={() => {}} onResult={() => {}} onProblem={onProblem} />
  );

  it("デスクトップ版で証明が通らなければ、枠を出さずコードも渡さず、unreachable にする", async () => {
    env.token = null;
    const onProblem = vi.fn();
    vi.useFakeTimers();
    const r = mount(frame(onProblem));
    await exhaustRetries();
    expect(r.container.querySelector("iframe")).toBeNull();
    expect(onProblem).toHaveBeenCalledWith("unreachable");
  });

  it("証明が通れば、今までどおりコードを渡す", async () => {
    const onProblem = vi.fn();
    const r = mount(frame(onProblem));
    await act(async () => {});
    expect(sendReadyToAll(r.container)).toEqual([expect.objectContaining({ code: "print(1)" })]);
    expect(onProblem).not.toHaveBeenCalled();
  });
});
