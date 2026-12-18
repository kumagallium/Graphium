// @vitest-environment jsdom
// McpAppPanel の大きく開く・ファイルの保存・未対応の注記を、橋を差し替えて確かめる

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

type FakeBridge = {
  oninitialized?: () => void;
  onrequestdisplaymode?: (p: { mode: string }) => Promise<{ mode: string }>;
  onrequestteardown?: () => void;
  ondownloadfile?: (p: { contents: unknown[] }) => Promise<{ isError?: boolean }>;
  oncreatesamplingmessage?: () => Promise<unknown>;
  [k: string]: unknown;
};
const bridges: FakeBridge[] = [];
const contextChanges: Array<Record<string, unknown>> = [];
const created: Array<{ caps: unknown; options: { hostContext?: Record<string, unknown> } }> = [];
let appCaps: { availableDisplayModes?: string[] } | undefined = { availableDisplayModes: ["inline", "fullscreen"] };
vi.mock("@modelcontextprotocol/ext-apps/app-bridge", () => ({
  AppBridge: class {
    constructor(_c: unknown, _i: unknown, caps: unknown, options: { hostContext?: Record<string, unknown> }) {
      bridges.push(this as unknown as FakeBridge);
      created.push({ caps, options });
    }
    connect = async () => {};
    close = async () => {};
    sendToolInput = async () => {};
    sendToolResult = async () => {};
    teardownResource = async () => {};
    getAppCapabilities = () => appCaps;
    sendHostContextChange = async (c: Record<string, unknown>) => {
      contextChanges.push(c);
    };
  },
  PostMessageTransport: class {},
}));
vi.mock("../ai-assistant/api", () => ({
  callMcpAppTool: vi.fn(),
  confirmToolWithDialog: vi.fn(),
  fetchMcpAppResource: vi.fn(),
  McpAppApiError: class extends Error {},
}));
const downloadBlob = vi.fn(async (_b: Blob, _n: string) => true);
vi.mock("../../lib/download-file", () => ({ downloadBlob: (b: Blob, n: string) => downloadBlob(b, n) }));
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => [] }));
vi.mock("../../lib/external-link", () => ({ openExternalUrl: vi.fn() }));

import { LocaleProvider } from "../../i18n";
import { McpAppPanel } from "./McpAppPanel";

const PANEL = { server: "", tool: "t", resourceUri: "", input: {} };

function mount() {
  const r = render(
    <LocaleProvider>
      <McpAppPanel panel={PANEL} htmlSource={{ html: "<p>x</p>" }} fill />
    </LocaleProvider>,
  );
  const iframe = () => r.container.querySelector("iframe") as HTMLIFrameElement;
  const bridge = () => bridges[bridges.length - 1];
  const root = () => r.container.querySelector("[data-display-mode]") as HTMLElement;
  const q = (sel: string) => r.container.querySelector(sel) as HTMLElement | null;
  const init = () => act(() => bridge().oninitialized?.());
  return { ...r, iframe, bridge, root, q, init };
}

const file = (uri: string, text: string) => ({ type: "resource", resource: { uri, text, mimeType: "text/plain" } });

beforeEach(() => {
  bridges.length = 0;
  contextChanges.length = 0;
  created.length = 0;
  appCaps = { availableDisplayModes: ["inline", "fullscreen"] };
  downloadBlob.mockClear();
});
afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

describe("大きく開く", () => {
  it("初期化の文脈で inline・fullscreen を伝え、端末の情報を足す", () => {
    mount();
    const hc = created[0].options.hostContext!;
    expect(hc.availableDisplayModes).toEqual(["inline", "fullscreen"]);
    expect(hc.displayMode).toBe("inline");
    expect(hc.platform).toBe("web");
    expect(hc.deviceCapabilities).toBeTruthy();
  });

  it("全画面に対応する画面でだけボタンが出る", () => {
    const a = mount();
    expect(a.q("[data-test=panelExpandButton]")).toBeNull();
    a.init();
    const btn = a.q("[data-test=panelExpandButton]")!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute("aria-label")).toBeTruthy();
    expect(btn.getAttribute("data-tooltip")).toBeTruthy();
    cleanup();
    bridges.length = 0;
    appCaps = { availableDisplayModes: ["inline"] };
    const b = mount();
    b.init();
    expect(b.q("[data-test=panelExpandButton]")).toBeNull();
  });

  it("開く・戻す: iframe は同じ要素のまま、帯が出て、body のスクロールを止めて戻す。画面へ知らせる", () => {
    const p = mount();
    p.init();
    const el = p.iframe();
    fireEvent.click(p.q("[data-test=panelExpandButton]")!);
    expect(p.root().dataset.displayMode).toBe("fullscreen");
    expect(p.root().className).toContain("fixed inset-0");
    expect(p.q("[data-test=panelFullscreenBar]")).not.toBeNull();
    expect(p.q("[data-test=panelResizeHandle]")).toBeNull();
    expect(p.iframe()).toBe(el);
    expect(document.body.style.overflow).toBe("hidden");
    expect(contextChanges[contextChanges.length - 1]).toMatchObject({ displayMode: "fullscreen" });
    fireEvent.click(p.q("[data-test=panelRestoreButton]")!);
    expect(p.root().dataset.displayMode).toBe("inline");
    expect(p.iframe()).toBe(el);
    expect(document.body.style.overflow).toBe("");
    expect(contextChanges[contextChanges.length - 1]).toMatchObject({ displayMode: "inline" });
  });

  it("Esc で戻る。アンマウントでも body を戻す", () => {
    const p = mount();
    p.init();
    fireEvent.click(p.q("[data-test=panelExpandButton]")!);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(p.root().dataset.displayMode).toBe("inline");
    fireEvent.click(p.q("[data-test=panelExpandButton]")!);
    expect(document.body.style.overflow).toBe("hidden");
    p.unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("承認のダイアログが出ているときの Esc では戻さない", () => {
    const p = mount();
    p.init();
    fireEvent.click(p.q("[data-test=panelExpandButton]")!);
    const modal = document.createElement("div");
    modal.dataset.modalPortal = "true";
    document.body.appendChild(modal);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(p.root().dataset.displayMode).toBe("fullscreen");
    modal.remove();
  });

  it("画面からの fullscreen は、利用者がその枠を触っているときだけ受ける", async () => {
    const p = mount();
    p.init();
    expect(await p.bridge().onrequestdisplaymode!({ mode: "fullscreen" })).toEqual({ mode: "inline" });
    expect(p.root().dataset.displayMode).toBe("inline");
    p.iframe().tabIndex = 0;
    p.iframe().focus();
    let r: { mode: string } | undefined;
    await act(async () => {
      r = await p.bridge().onrequestdisplaymode!({ mode: "fullscreen" });
    });
    expect(r).toEqual({ mode: "fullscreen" });
    expect(p.root().dataset.displayMode).toBe("fullscreen");
    await act(async () => {
      r = await p.bridge().onrequestdisplaymode!({ mode: "inline" });
    });
    expect(r).toEqual({ mode: "inline" });
    expect(p.root().dataset.displayMode).toBe("inline");
  });

  it("request-teardown は全画面のときだけ戻す", () => {
    const p = mount();
    p.init();
    act(() => p.bridge().onrequestteardown?.());
    expect(p.root().dataset.displayMode).toBe("inline");
    expect(p.q("[data-test=panelExpandButton]")).not.toBeNull();
    fireEvent.click(p.q("[data-test=panelExpandButton]")!);
    act(() => p.bridge().onrequestteardown?.());
    expect(p.root().dataset.displayMode).toBe("inline");
  });
});

describe("未対応の注記", () => {
  it("pip の頼みで、現在の見せ方を返し、注記が出る", async () => {
    const p = mount();
    p.init();
    expect(p.q("[data-test=panelUnsupportedNote]")).toBeNull();
    let r: { mode: string } | undefined;
    await act(async () => {
      r = await p.bridge().onrequestdisplaymode!({ mode: "pip" });
    });
    expect(r).toEqual({ mode: "inline" });
    expect(p.q("[data-test=panelUnsupportedNote]")).not.toBeNull();
  });

  it("sampling を呼ばれたら記録してエラーを投げる", async () => {
    const p = mount();
    p.init();
    await act(async () => {
      await expect(p.bridge().oncreatesamplingmessage!()).rejects.toThrow();
    });
    expect(p.q("[data-test=panelUnsupportedNote]")).not.toBeNull();
  });
});

describe("ファイルの保存", () => {
  const request = (p: ReturnType<typeof mount>, contents: unknown[]) => {
    let promise!: Promise<{ isError?: boolean }>;
    act(() => {
      promise = p.bridge().ondownloadfile!({ contents });
    });
    return promise;
  };

  it("能力に downloadFile を宣言する", () => {
    mount();
    expect(created[0].caps).toMatchObject({ downloadFile: {} });
  });

  it("候補が無ければ行を出さずエラー。リンクだけなら未対応の注記", async () => {
    const p = mount();
    p.init();
    const r = await request(p, [{ type: "resource_link", uri: "https://example.com/a.pdf", name: "a" }]);
    expect(r).toEqual({ isError: true });
    expect(p.q("[data-test=panelDownloadRequest]")).toBeNull();
    expect(p.q("[data-test=panelUnsupportedNote]")).not.toBeNull();
  });

  it("行が出て、「やめる」で isError", async () => {
    const p = mount();
    p.init();
    const promise = request(p, [file("x://h/a.txt", "hello")]);
    const row = p.q("[data-test=panelDownloadRequest]")!;
    expect(row.textContent).toContain("a.txt");
    const buttons = row.querySelectorAll("button");
    fireEvent.click(buttons[1]);
    expect(await promise).toEqual({ isError: true });
    expect(p.q("[data-test=panelDownloadRequest]")).toBeNull();
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("「保存する」で順に保存して {}。1 つ失敗したら isError", async () => {
    const p = mount();
    p.init();
    let promise = request(p, [file("x://h/a.txt", "1"), file("x://h/b.txt", "2")]);
    await act(async () => {
      fireEvent.click(p.q("[data-test=panelDownloadRequest]")!.querySelectorAll("button")[0]);
    });
    expect(await promise).toEqual({});
    expect(downloadBlob.mock.calls.map((c) => c[1])).toEqual(["a.txt", "b.txt"]);

    downloadBlob.mockClear();
    downloadBlob.mockResolvedValueOnce(false);
    promise = request(p, [file("x://h/a.txt", "1"), file("x://h/b.txt", "2")]);
    await act(async () => {
      fireEvent.click(p.q("[data-test=panelDownloadRequest]")!.querySelectorAll("button")[0]);
    });
    expect(await promise).toEqual({ isError: true });
    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  it("確認を出している間の次の頼みは断り、行の中身は変えない。アンマウントで終わる", async () => {
    const p = mount();
    p.init();
    const first = request(p, [file("x://h/a.txt", "1")]);
    const second = request(p, [file("x://h/b.exe", "2")]);
    expect(await second).toEqual({ isError: true });
    const row = p.q("[data-test=panelDownloadRequest]")!.textContent!;
    expect(row).toContain("a.txt");
    expect(row).not.toContain("b.exe");
    p.unmount();
    expect(await first).toEqual({ isError: true });
  });
});
