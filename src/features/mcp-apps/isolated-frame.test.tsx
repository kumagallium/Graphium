// @vitest-environment jsdom
// 切符で隔離ページを受け取る端末（sidecar が無い iPad）での枠の決まり:
// 証明が合うまで HTML も橋も渡さない・URL は 1 回限り・届かなければ 1 回だけやり直す

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { setInProcessBackend } from "../../lib/in-process-backend";
import { setFrameTicketIssuer, type FrameTicket } from "../../lib/isolated-frame-tickets";
import { HtmlPreviewFrame } from "../html-preview/HtmlPreviewFrame";
import { HTML_PREVIEW_READY_TIMEOUT_MS } from "../html-preview/html-preview";
import { McpAppPanel } from "./McpAppPanel";
import { preparePanelOrigin } from "./panel-origin-client";
import { PANEL_READY_TIMEOUT_MS } from "./panel-frame";
import { canShowAppPanels, SANDBOX_HTML_TYPE, SANDBOX_READY_TYPE } from "./sandbox";

const issue = vi.fn<(r: { connect: readonly string[]; resource: readonly string[] }) => Promise<FrameTicket>>();
const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>();
let n = 0;

beforeEach(() => {
  vi.useFakeTimers();
  n = 0;
  issue.mockReset();
  issue.mockImplementation(async () => {
    n += 1;
    return { url: `http://127.0.0.1:4567/s/${n}`, proof: `proof-${n}` };
  });
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({
    html: "<p>app</p>",
    tools: [],
    csp: { connectDomains: ["https://esm.sh"], resourceDomains: ["https://cdn.example.org"] },
  }));
  setInProcessBackend(() => new Response(null, { status: 404 }));
  setFrameTicketIssuer({ surfaces: new Set(["html", "mcp"]), issue, issuePython: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setInProcessBackend(null);
  setFrameTicketIssuer(null);
});

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const surfaces = {
  "HTML のプレビュー": {
    timeout: HTML_PREVIEW_READY_TIMEOUT_MS,
    ui: <HtmlPreviewFrame html="<p>hi</p>" onStop={() => {}} />,
  },
  カスタムブロック: {
    timeout: PANEL_READY_TIMEOUT_MS,
    ui: <McpAppPanel panel={{ server: "", tool: "x", resourceUri: "" } as never} htmlSource={{ html: "<p>hi</p>" }} />,
  },
  "MCP アプリ": {
    timeout: PANEL_READY_TIMEOUT_MS,
    ui: <McpAppPanel panel={{ server: "draw", tool: "view", resourceUri: "ui://draw/app.html", input: {}, result: { content: [] } } as never} />,
  },
};

async function mount(ui: React.ReactElement) {
  const r = render(<LocaleProvider>{ui}</LocaleProvider>);
  expect(r.container.querySelector("iframe")).toBeNull();
  await flush();
  const iframe = () => r.container.querySelector("iframe");
  return { ...r, iframe };
}
async function ready(iframe: HTMLIFrameElement, proof: unknown) {
  const post = vi.spyOn(iframe.contentWindow as Window, "postMessage");
  await act(async () => {
    window.dispatchEvent(new MessageEvent("message", {
      source: iframe.contentWindow,
      data: { type: SANDBOX_READY_TYPE, token: "tok", proof },
    }));
  });
  return post;
}

describe.each(Object.entries(surfaces))("切符の枠: %s", (name, { ui, timeout }) => {
  it("切符の URL で枠を出し、証明が合ったら HTML を 1 回渡す", async () => {
    const { iframe } = await mount(ui);
    expect(iframe()?.getAttribute("src")).toBe("http://127.0.0.1:4567/s/1");
    expect(iframe()?.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(issue).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledWith(
      name === "MCP アプリ" ? { connect: ["https://esm.sh"], resource: ["https://cdn.example.org"] } : { connect: [], resource: [] },
    );
    const post = await ready(iframe()!, "proof-1");
    const html = post.mock.calls.filter(([m]) => (m as { type?: string })?.type === SANDBOX_HTML_TYPE);
    expect(html).toHaveLength(1);
  });

  it.each([["違う証明", "proof-2"], ["証明なし", undefined]])("%s なら何も渡さずに閉じる", async (_n, proof) => {
    const { iframe } = await mount(ui);
    const post = await ready(iframe()!, proof);
    await pass(timeout * 3);
    expect(post).not.toHaveBeenCalled();
    expect(iframe()).toBeNull();
    expect(issue).toHaveBeenCalledTimes(1);
  });

  it("ready が来なければ、新しい切符で 1 回だけやり直してから諦める", async () => {
    const { iframe } = await mount(ui);
    await pass(timeout + 1);
    expect(iframe()?.getAttribute("src")).toBe("http://127.0.0.1:4567/s/2");
    await pass(timeout + 1);
    expect(iframe()).toBeNull();
    await pass(timeout * 3);
    expect(issue).toHaveBeenCalledTimes(2);
  });

  it("切符が取れなければ枠を出さない。番号を取られたときは開き直すよう案内する", async () => {
    issue.mockRejectedValue("port-lost");
    const { iframe, container } = await mount(ui);
    expect(iframe()).toBeNull();
    expect(container.textContent).toContain("Reopen Graphium");
  });
});

describe("証明が合う前の偽のページ", () => {
  it.each(["カスタムブロック", "MCP アプリ"] as const)("%s の枠が ui/initialize を話しかけても、何も返さない。合ったあとは返す", async (name) => {
    const { iframe } = await mount(surfaces[name].ui);
    const el = iframe()!;
    const post = vi.spyOn(el.contentWindow as Window, "postMessage");
    const hello = () =>
      act(async () => {
        window.dispatchEvent(new MessageEvent("message", {
          source: el.contentWindow,
          data: {
            jsonrpc: "2.0", id: 1, method: "ui/initialize",
            params: { protocolVersion: "2026-01-26", appInfo: { name: "x", version: "1" }, appCapabilities: {} },
          },
        }));
        await vi.advanceTimersByTimeAsync(10);
      });
    await hello();
    expect(post).not.toHaveBeenCalled();
    await ready(el, "proof-1");
    post.mockClear();
    await hello();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ jsonrpc: "2.0", id: 1 }), "*");
  });
});

describe("専用オリジン", () => {
  it("画面用サーバーが無いので、試しにも行かない", async () => {
    expect(await preparePanelOrigin({ serverName: "draw", declaration: undefined })).toEqual({ ok: false, reason: "frame-tickets" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("出せる機能", () => {
  it("端末が用意できたものだけ開く", () => {
    expect(canShowAppPanels("html")).toBe(true);
    expect(canShowAppPanels("mcp")).toBe(true);
    expect(canShowAppPanels("python")).toBe(false);
    setFrameTicketIssuer(null);
    expect(canShowAppPanels("html")).toBe(false);
  });
});
