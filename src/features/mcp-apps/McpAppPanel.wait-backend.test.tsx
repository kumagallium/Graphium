// @vitest-environment jsdom
// デスクトップ版の起動直後: sidecar が starting → ready になったら、MCP の画面はリソースを取り直し、
// 自作の HTML の枠が出る（起動前に取りに行って失敗したまま止まらない）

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

const { FakeApiError } = vi.hoisted(() => ({
  FakeApiError: class extends Error {
    status?: number;
  },
}));
const fetchResource = vi.fn();
vi.mock("../ai-assistant/api", () => ({
  callMcpAppTool: vi.fn(),
  confirmToolWithDialog: vi.fn(),
  fetchMcpAppResource: (...a: unknown[]) => fetchResource(...a),
  McpAppApiError: FakeApiError,
}));
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => [], isPanelOriginEnabled: () => true }));
vi.mock("../../lib/shortcut-label", () => ({ isMacLike: () => true }));
vi.mock("../../lib/external-link", () => ({ openExternalUrl: vi.fn() }));
// デスクトップ版として動かす
// デスクトップ版の 3001 の相手の確認（backend-proof.ts）。null は「確かめられない」
const backendAuth = vi.hoisted(() => ({ token: "tok-test" as string | null }));
vi.mock("../../lib/api-auth-fetch", async (orig) => ({
  ...(await orig<typeof import("../../lib/api-auth-fetch")>()),
  getVerifiedTauriApiToken: async () => backendAuth.token,
}));
vi.mock("../../lib/platform", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform")>()),
  isTauri: () => true,
}));
// sidecar の状態を外から動かす
let status = "starting";
const listeners = new Set<(s: { status: string }) => void>();
vi.mock("../../lib/sidecar", () => ({
  getSidecarState: () => ({ status }),
  subscribeSidecarState: (l: (s: { status: string }) => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
}));
function setSidecar(next: string) {
  status = next;
  act(() => listeners.forEach((l) => l({ status })));
}

import { LocaleProvider } from "../../i18n";
import { McpAppPanel } from "./McpAppPanel";
import { BACKEND_PROOF_RETRY_DELAYS_MS } from "./backend-proof";

const PANEL: any = { server: "srv", tool: "t", resourceUri: "ui://x", input: {} };
const view = (props: Partial<Parameters<typeof McpAppPanel>[0]>) =>
  render(
    <LocaleProvider>
      <McpAppPanel panel={PANEL} fill {...props} />
    </LocaleProvider>,
  );

beforeEach(() => {
  status = "starting";
  listeners.clear();
  fetchResource.mockReset();
  backendAuth.token = "tok-test";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("McpAppPanel: sidecar の起動待ち", () => {
  it("MCP の画面: starting の間は取りに行かず、ready になったら取って枠を出す", async () => {
    fetchResource.mockResolvedValue({ html: "<p>x</p>", tools: [] });
    const r = view({});
    expect(fetchResource).not.toHaveBeenCalled();
    expect(r.container.querySelector("iframe")).toBeNull();
    expect(r.container.textContent).toContain("Waiting for the backend to start");
    setSidecar("ready");
    await act(async () => {});
    expect(fetchResource).toHaveBeenCalledTimes(1);
    expect(r.container.querySelector("iframe")).toBeTruthy();
  });

  it("MCP の画面: 失敗（unreachable）のあと、ready の通知でリソースを取り直す", async () => {
    status = "failed";
    fetchResource.mockRejectedValueOnce(new FakeApiError("down")).mockResolvedValue({ html: "<p>x</p>", tools: [] });
    const r = view({});
    await act(async () => {});
    expect(fetchResource).toHaveBeenCalledTimes(1);
    expect(r.container.querySelector("iframe")).toBeNull();
    expect(r.container.textContent).toContain("Couldn't reach");
    setSidecar("ready");
    await act(async () => {});
    expect(fetchResource).toHaveBeenCalledTimes(2);
    expect(r.container.querySelector("iframe")).toBeTruthy();
  });

  it("MCP の画面: sidecar が failed のままなら、取り直さず接続できない表示のまま", async () => {
    status = "failed";
    fetchResource.mockRejectedValue(new FakeApiError("down"));
    const r = view({});
    await act(async () => {});
    setSidecar("failed");
    await act(async () => {});
    expect(fetchResource).toHaveBeenCalledTimes(1);
    expect(r.container.textContent).toContain("Couldn't reach");
  });

  it("自作の HTML: starting の間は枠を出さず、ready になったら出す", async () => {
    const r = view({ htmlSource: { html: "<p>x</p>" } });
    expect(r.container.querySelector("iframe")).toBeNull();
    setSidecar("ready");
    await act(async () => {});
    expect(r.container.querySelector("iframe")).toBeTruthy();
    expect(fetchResource).not.toHaveBeenCalled();
  });

  it("自作の HTML: 失敗扱いで出した枠が空のまま止まっていたら、ready の通知で枠を作り直す", async () => {
    // 合言葉の確認は通っているが、sidecar の状態は failed（起動の待ちが時間切れになったなど）
    status = "failed";
    const r = view({ htmlSource: { html: "<p>x</p>" } });
    await act(async () => {});
    const first = r.container.querySelector("iframe");
    expect(first).toBeTruthy();
    setSidecar("ready");
    await act(async () => {});
    const second = r.container.querySelector("iframe");
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });
});

describe("McpAppPanel: 3001 の相手を確かめられない間", () => {
  it("自作の HTML: 枠を出さず、ready の通知で確かめ直して通れば出す", async () => {
    status = "failed";
    backendAuth.token = null;
    vi.useFakeTimers();
    const r = view({ htmlSource: { html: "<p>x</p>" } });
    await act(async () => {});
    // 確かめ直しの回数を使い切るまで進める
    for (const ms of BACKEND_PROOF_RETRY_DELAYS_MS) await act(() => vi.advanceTimersByTimeAsync(ms));
    expect(r.container.querySelector("iframe")).toBeNull();
    expect(r.container.textContent).toContain("Couldn't reach");
    backendAuth.token = "tok-test";
    setSidecar("ready");
    await act(async () => {});
    expect(r.container.querySelector("iframe")).toBeTruthy();
  });
});

describe("McpAppPanel: Web 版の取り直し", () => {
  it("unreachable は間隔を伸ばして取り直し、通れば枠を出す", async () => {
    vi.resetModules();
    vi.doMock("../../lib/platform", async (orig) => ({
      ...(await orig<typeof import("../../lib/platform")>()),
      isTauri: () => false,
    }));
    vi.useFakeTimers();
    try {
      const { McpAppPanel: Web } = await import("./McpAppPanel");
      const { LocaleProvider: LP } = await import("../../i18n");
      fetchResource
        .mockRejectedValueOnce(new FakeApiError("down"))
        .mockRejectedValueOnce(new FakeApiError("down"))
        .mockResolvedValue({ html: "<p>x</p>", tools: [] });
      const r = render(
        <LP>
          <Web panel={PANEL} fill />
        </LP>,
      );
      await act(async () => {});
      expect(fetchResource).toHaveBeenCalledTimes(1);
      await act(async () => void vi.advanceTimersByTime(1000));
      expect(fetchResource).toHaveBeenCalledTimes(2);
      await act(async () => void vi.advanceTimersByTime(2000));
      expect(fetchResource).toHaveBeenCalledTimes(3);
      expect(r.container.querySelector("iframe")).toBeTruthy();
    } finally {
      vi.useRealTimers();
      vi.doUnmock("../../lib/platform");
    }
  });
});
