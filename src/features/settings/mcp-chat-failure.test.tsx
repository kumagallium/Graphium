// @vitest-environment jsdom
// チャットでつながらなかった MCP サーバーは、回答ではなく設定の一覧のその行に出る。
// 接続テストが通る・サーバーを消すと、記録ごと消える。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { mcpConnectionFailure, recordMcpConnectionResults } from "../ai-assistant/mcp-connection-failures";
import type { McpServerEntry } from "./store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} as Record<string, unknown> },
  Document: () => null,
  Page: () => null,
}));

if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

const STORAGE_KEY = "graphium-settings";
const fetchMock = vi.fn();

beforeEach(() => {
  localStorage.clear();
  (window as unknown as Record<string, unknown>).__TAURI__ = {};
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => ({
    ok: true,
    status: 200,
    json: async () => (String(url).endsWith("/mcp/test") ? { ok: true, tools: ["a", "b"] } : { models: [], default: null }),
    text: async () => "{}",
  }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  __setConfirmResponderForTest(null);
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).__TAURI__;
  localStorage.clear();
});

const DOWN: McpServerEntry = { type: "remote", id: "r1", name: "down", url: "https://example.com/mcp", transport: "streamable-http", enabled: true };
const FINE: McpServerEntry = { ...DOWN, id: "r2", name: "fine" };

async function openSettings() {
  const { SettingsModal } = await import("./modal");
  render(
    <LocaleProvider>
      <SettingsModal isOpen onClose={vi.fn()} initialTab="connections" />
    </LocaleProvider>,
  );
}

describe("設定 › MCP サーバー: 前回のチャットでつながらなかった印", () => {
  it("つながらなかったサーバーの行にだけ、理由つきで出る", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [DOWN, FINE] }));
    recordMcpConnectionResults(["down", "fine"], [{ name: "down", message: "ECONNREFUSED" }]);
    await openSettings();
    const line = await screen.findByText("Could not connect in the last chat: ECONNREFUSED");
    expect(line.parentElement?.textContent).toContain("down");
    expect(screen.getAllByText(/Could not connect in the last chat/)).toHaveLength(1);
  });

  it("オフにしたサーバーには出さない", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [{ ...DOWN, enabled: false }] }));
    recordMcpConnectionResults(["down"], [{ name: "down", message: "ECONNREFUSED" }]);
    await openSettings();
    await screen.findByRole("button", { name: /Add MCP server/ });
    expect(screen.queryByText(/Could not connect in the last chat/)).toBeNull();
  });

  it("接続テストが通ると、印も記録も消える", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [DOWN] }));
    recordMcpConnectionResults(["down"], [{ name: "down", message: "ECONNREFUSED" }]);
    await openSettings();
    await screen.findByText(/Could not connect in the last chat/);
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => expect(mcpConnectionFailure("down")).toBeUndefined());
    await waitFor(() => expect(screen.queryByText(/Could not connect in the last chat/)).toBeNull());
  });

  it("サーバーを消すと、記録も消える", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [DOWN] }));
    recordMcpConnectionResults(["down"], [{ name: "down", message: "ECONNREFUSED" }]);
    __setConfirmResponderForTest(() => true);
    await openSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mcpConnectionFailure("down")).toBeUndefined());
  });
});
