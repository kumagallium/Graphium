// @vitest-environment jsdom
// McpAppPanel: 画面からの呼び出しを利用者が断ったあと（同じ枠では聞き直さない・待っているダイアログも取り下げる・見せ方）

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// 作られた橋を外から触れるように覚える
const bridges = vi.hoisted(() => [] as Array<{ oncalltool?: (p: { name: string; arguments?: Record<string, unknown> }) => Promise<unknown> }>);
vi.mock("@modelcontextprotocol/ext-apps/app-bridge", () => ({
  AppBridge: class {
    constructor() {
      bridges.push(this as never);
    }
    connect = async () => {};
    close = async () => {};
    sendToolInput = async () => {};
    sendToolResult = async () => {};
    teardownResource = async () => {};
    sendHostContextChange = async () => {};
  },
  PostMessageTransport: class {},
}));

const api = vi.hoisted(() => ({
  // 答えを外から返す: 呼ばれるたびに { request, signal, resolve } を積む
  asks: [] as Array<{ name: string; signal?: AbortSignal; resolve: (a: { approved: boolean; whileOpen: boolean }) => void }>,
  calls: [] as string[],
}));
vi.mock("../ai-assistant/api", () => ({
  callMcpAppTool: vi.fn(async (_s: string, name: string) => {
    api.calls.push(name);
    return { content: [{ type: "text", text: "ok" }] };
  }),
  confirmToolWithDialog: vi.fn(async () => false),
  confirmToolWithDialogDetail: vi.fn(
    (req: { name: string }, signal?: AbortSignal) =>
      new Promise((resolve) => {
        // 本物と同じく、取り下げたら断りとして答える
        const entry = { name: req.name, signal, resolve };
        api.asks.push(entry);
        signal?.addEventListener("abort", () => resolve({ approved: false, whileOpen: false }));
      }),
  ),
  fetchMcpAppResource: vi.fn(async () => ({
    html: "<p>panel</p>",
    tools: [
      { name: "write", title: "Write it" },
      { name: "sync", title: "Follow" },
      { name: "peek", readOnly: true },
    ],
  })),
  readMcpAppResource: vi.fn(),
  listMcpAppResources: vi.fn(),
  McpAppApiError: class extends Error {},
}));
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => [], isPanelOriginEnabled: () => false }));
vi.mock("../../lib/external-link", () => ({ openExternalUrl: vi.fn() }));
vi.mock("./panel-origin-client", async (orig) => ({
  ...(await orig<typeof import("./panel-origin-client")>()),
  preparePanelOrigin: async () => ({ ok: false, reason: "status-unavailable" }),
}));

import { LocaleProvider } from "../../i18n";
import { McpAppPanel } from "./McpAppPanel";

const PANEL = { server: "grid", tool: "open", resourceUri: "ui://grid/index.html", input: {}, result: { content: [] } };

function renderPanel(withSaved: boolean) {
  return render(
    <LocaleProvider>
      <McpAppPanel
        panel={PANEL}
        renderDeclined={
          withSaved
            ? ({ tool, retry }) => (
                <div data-test="saved">
                  saved:{tool}
                  <button onClick={retry}>show</button>
                </div>
              )
            : undefined
        }
      />
    </LocaleProvider>,
  );
}

async function bridge() {
  await waitFor(() => expect(bridges[bridges.length - 1]?.oncalltool).toBeTypeOf("function"));
  return bridges[bridges.length - 1]!;
}

const isDeclined = (r: unknown) => (r as { isError?: boolean }).isError === true;

beforeEach(() => {
  bridges.length = 0;
  api.asks.length = 0;
  api.calls.length = 0;
});
afterEach(() => cleanup());

describe("McpAppPanel: 断ったあと", () => {
  it("一度断ったら、同じ枠の確認の要る呼び出しは聞かずに断る（実行しない）。確認の要らない呼び出しは通る", async () => {
    renderPanel(false);
    const b = await bridge();
    const first = b.oncalltool!({ name: "write", arguments: { a: 1 } });
    await waitFor(() => expect(api.asks).toHaveLength(1));
    act(() => api.asks[0].resolve({ approved: false, whileOpen: false }));
    expect(isDeclined(await first)).toBe(true);

    // 画面が呼び直しても、ダイアログは出ない
    for (let i = 0; i < 3; i++) expect(isDeclined(await act(() => b.oncalltool!({ name: "sync", arguments: { v: i } })))).toBe(true);
    expect(api.asks).toHaveLength(1);
    expect(api.calls).toEqual([]);
    // 読むだけの道具は確認が要らないので通る
    await act(() => b.oncalltool!({ name: "peek" }));
    expect(api.calls).toEqual(["peek"]);

    // 枠の下に一言（赤いエラーではない）と、止めた回数
    const note = await screen.findByRole("status");
    expect(note.textContent).toContain("Write it");
    expect(note.textContent).toContain("3");
  });

  it("断ったら、同じ枠で待っているダイアログも取り下げる", async () => {
    renderPanel(false);
    const b = await bridge();
    const a = b.oncalltool!({ name: "write" });
    const c = b.oncalltool!({ name: "sync" });
    await waitFor(() => expect(api.asks).toHaveLength(2));
    act(() => api.asks[0].resolve({ approved: false, whileOpen: false }));
    expect(isDeclined(await a)).toBe(true);
    expect(api.asks[1].signal?.aborted).toBe(true);
    expect(isDeclined(await c)).toBe(true);
    expect(api.calls).toEqual([]);
  });

  it("「もう一度確かめる」のあとは、また聞く（聞かずに通すことはない）", async () => {
    renderPanel(false);
    const b = await bridge();
    const first = b.oncalltool!({ name: "write" });
    await waitFor(() => expect(api.asks).toHaveLength(1));
    act(() => api.asks[0].resolve({ approved: false, whileOpen: false }));
    await first;
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    const again = b.oncalltool!({ name: "write" });
    await waitFor(() => expect(api.asks).toHaveLength(2));
    expect(api.asks[1].signal?.aborted).toBe(false);
    act(() => api.asks[1].resolve({ approved: true, whileOpen: false }));
    expect(isDeclined(await again)).toBe(false);
    expect(api.calls).toEqual(["write"]);
  });

  it("開いただけで断ったら、枠を外して保存した内容で見せる。開き直すと新しい枠でまた聞く", async () => {
    const { container } = renderPanel(true);
    const b = await bridge();
    const first = b.oncalltool!({ name: "write" });
    await waitFor(() => expect(api.asks).toHaveLength(1));
    act(() => api.asks[0].resolve({ approved: false, whileOpen: false }));
    await first;
    expect((await screen.findByText(/saved:Write it/)).closest("[data-test=saved]")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();

    const before = bridges.length;
    fireEvent.click(screen.getByRole("button", { name: "show" }));
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    await waitFor(() => expect(bridges.length).toBeGreaterThan(before));
    const nb = bridges[bridges.length - 1]!;
    const again = nb.oncalltool!({ name: "write" });
    await waitFor(() => expect(api.asks).toHaveLength(2));
    act(() => api.asks[1].resolve({ approved: true, whileOpen: false }));
    expect(isDeclined(await again)).toBe(false);
  });

  it("この枠で何か実行したあとに断ったら、枠は残して一言だけ出す", async () => {
    const { container } = renderPanel(true);
    const b = await bridge();
    const ok = b.oncalltool!({ name: "write" });
    await waitFor(() => expect(api.asks).toHaveLength(1));
    act(() => api.asks[0].resolve({ approved: true, whileOpen: false }));
    await ok;
    const no = b.oncalltool!({ name: "sync" });
    await waitFor(() => expect(api.asks).toHaveLength(2));
    act(() => api.asks[1].resolve({ approved: false, whileOpen: false }));
    await no;
    await screen.findByRole("button", { name: "Ask again" });
    expect(screen.queryByText(/saved:/)).toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});
