// @vitest-environment jsdom
// MCP サーバーの登録は、設定の下の「保存」を押さなくてもその場で保存される。
// 以前は「つながった」と出たあと、保存を押さずに閉じると登録が消え、チャットに道具が渡らなかった。
// ほかの項目の未保存の変更は巻き込まない。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { saveMcpServers, type McpServerEntry } from "./store";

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
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as { mcpServers?: McpServerEntry[]; registryUrl?: string };

const fetchMock = vi.fn();

beforeEach(() => {
  localStorage.clear();
  (window as unknown as Record<string, unknown>).__TAURI__ = {};
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ models: [], default: null }),
    text: async () => "{}",
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  __setConfirmResponderForTest(null);
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).__TAURI__;
  localStorage.clear();
});

const REMOTE: McpServerEntry = { type: "remote", id: "r1", name: "kept", url: "https://example.com/mcp", transport: "streamable-http", enabled: true };

describe("saveMcpServers", () => {
  it("MCP の登録だけを書き換え、ほかの保存済みの項目は残す", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ model: "my-model", disabledTools: ["x"], mcpServers: [] }));
    saveMcpServers([REMOTE]);
    const s = stored() as { mcpServers?: McpServerEntry[]; model?: string; disabledTools?: string[] };
    expect(s.mcpServers?.map((e) => e.name)).toEqual(["kept"]);
    expect(s.model).toBe("my-model");
    expect(s.disabledTools).toEqual(["x"]);
  });
});

async function openSettings() {
  const { SettingsModal } = await import("./modal");
  const onClose = vi.fn();
  render(
    <LocaleProvider>
      <SettingsModal isOpen onClose={onClose} initialTab="connections" />
    </LocaleProvider>,
  );
  return onClose;
}

describe("設定 › MCP サーバー: その場で保存", () => {
  it("開いただけでは書き換えない（保存済みの一覧をそのまま残す）", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [REMOTE] }));
    const before = localStorage.getItem(STORAGE_KEY);
    await openSettings();
    await screen.findByRole("button", { name: /Add MCP server/ });
    await new Promise((r) => setTimeout(r, 20));
    expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("足したサーバーは「保存」を押さなくても保存されている", async () => {
    __setConfirmResponderForTest(() => true);
    await openSettings();
    fireEvent.click(await screen.findByRole("button", { name: /Add MCP server/ }));
    fireEvent.click(await screen.findByText(/Advanced setup/));
    const textarea = (await screen.findByPlaceholderText(/mcpServers/)) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: JSON.stringify({ mcpServers: { demo: { command: "uvx", args: ["demo-mcp"] } } }) } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(stored().mcpServers?.map((s) => s.name)).toEqual(["demo"]));
  });

  it("消したサーバーも、その場で保存から消える", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [REMOTE] }));
    __setConfirmResponderForTest(() => true);
    await openSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(stored().mcpServers ?? []).toEqual([]));
  });

  it("サーバーを消すと、残すサーバー id の一覧で画面の専用オリジンの掃除を頼む（all は使わない）", async () => {
    const OTHER: McpServerEntry = { ...REMOTE, id: "r2", name: "gone" };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [REMOTE, OTHER] }));
    __setConfirmResponderForTest(() => true);
    await openSettings();
    fireEvent.click((await screen.findAllByRole("button", { name: "Remove" }))[1]);
    await waitFor(() => expect(stored().mcpServers?.map((e) => e.id)).toEqual(["r1"]));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/panel-origin/prune"));
      expect(call).toBeTruthy();
      expect(JSON.parse(call![1].body)).toEqual({ serverIds: ["r1"] });
    });
    // 削除したサーバーの保存領域の掃除（nonce の取得）が、prune より先
    const names = fetchMock.mock.calls.map((c) => String(c[0]).split("/panel-origin/")[1]).filter(Boolean);
    expect(names.indexOf("nonce")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("nonce")).toBeLessThan(names.indexOf("prune"));
    const nonceCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/panel-origin/nonce"))!;
    expect(JSON.parse(nonceCall[1].body)).toEqual({ serverId: "r2" });
  });

  it("最後の 1 台を消したときは、明示の全消し（all: true）で頼む", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [REMOTE] }));
    __setConfirmResponderForTest(() => true);
    await openSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/panel-origin/prune"));
      expect(call).toBeTruthy();
      expect(JSON.parse(call![1].body)).toEqual({ serverIds: [], all: true });
    });
  });

  it("開いただけ・追加だけでは掃除を頼まない", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [REMOTE] }));
    await openSettings();
    await screen.findByRole("button", { name: /Add MCP server/ });
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/panel-origin/prune"))).toBe(false);
  });

  it("「画面を専用の場所で開く」: オフにして保存すると false が残り、オンに戻して保存すると項目が消える（既存値とのマージで残らない）", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mcpServers: [REMOTE] }));
    await openSettings();
    const cb = (await screen.findByRole("button", { name: /Add MCP server/ }), document.querySelector("[data-test=panelOriginToggle]") as HTMLInputElement);
    expect(cb.checked).toBe(true);
    fireEvent.click(cb);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect((stored() as { panelOriginEnabled?: boolean }).panelOriginEnabled).toBe(false));
    cleanup();
    await openSettings();
    const cb2 = (await screen.findByRole("button", { name: /Add MCP server/ }), document.querySelector("[data-test=panelOriginToggle]") as HTMLInputElement);
    expect(cb2.checked).toBe(false);
    fireEvent.click(cb2);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect("panelOriginEnabled" in stored()).toBe(false));
  });
});
