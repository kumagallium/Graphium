// @vitest-environment jsdom
// McpAppPanel の高さ: 画面の申告（反響・同じ値・時間切れ）と取っ手の確定を、橋を差し替えて確かめる

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

type FakeBridge = {
  oninitialized?: () => void;
  onsizechange?: (p: { height?: number }) => void;
  [k: string]: unknown;
};
const bridges: FakeBridge[] = [];
const contextChanges: unknown[] = [];
vi.mock("@modelcontextprotocol/ext-apps/app-bridge", () => ({
  AppBridge: class {
    constructor() {
      bridges.push(this as unknown as FakeBridge);
    }
    connect = async () => {};
    close = async () => {};
    sendToolInput = async () => {};
    sendToolResult = async () => {};
    teardownResource = async () => {};
    sendHostContextChange = async (c: unknown) => {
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
vi.mock("../settings/store", () => ({ getEnabledMcpServers: () => [] }));
vi.mock("../../lib/external-link", () => ({ openExternalUrl: vi.fn() }));

import { LocaleProvider } from "../../i18n";
import { McpAppPanel } from "./McpAppPanel";
import { PANEL_INITIAL_HEIGHT, PANEL_REPORT_WAIT_MS } from "./sandbox";

const PANEL = { server: "", tool: "t", resourceUri: "", input: {} };

function mount(props: Partial<Parameters<typeof McpAppPanel>[0]> = {}) {
  const r = render(
    <LocaleProvider>
      <McpAppPanel panel={PANEL} htmlSource={{ html: "<p>x</p>" }} fill {...props} />
    </LocaleProvider>,
  );
  const iframe = () => r.container.querySelector("iframe") as HTMLIFrameElement;
  const bridge = () => bridges[bridges.length - 1];
  const height = () => iframe().style.height;
  /** 初期化して、画面からの申告を順に流す */
  const init = () => act(() => bridge().oninitialized?.());
  const report = (h: number) => act(() => bridge().onsizechange?.({ height: h }));
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  return { ...r, iframe, bridge, height, init, report, wait };
}

beforeEach(() => {
  vi.useFakeTimers();
  bridges.length = 0;
  contextChanges.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("McpAppPanel の高さ", () => {
  it("申告が 1 回も無ければ、時間切れで幅の 4:3（jsdom は幅 0 なので 480px）", () => {
    const p = mount();
    p.init();
    expect(p.height()).toBe(`${PANEL_INITIAL_HEIGHT}px`);
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("480px");
  });

  it("従う申告（大きい値）があれば、時間切れでも動かさない", () => {
    const p = mount();
    p.init();
    p.report(600);
    expect(p.height()).toBe("600px");
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("600px");
  });

  it("今と同じ値の申告も申告として数える（作り直した枠で同じ高さを申告する画面を飛ばさない）", () => {
    const p = mount();
    p.init();
    p.report(300);
    p.report(300);
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("300px");
  });

  it("初期の高さの枠が、同じ 240 を 1 回だけ申告したら、枠いっぱいに描く画面とみなして 4:3（music-studio の楽譜）", () => {
    const p = mount();
    p.init();
    p.report(PANEL_INITIAL_HEIGHT);
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("480px");
  });

  it("初期の枠に近い反響が 1 回だけで止まったら、枠いっぱいに描く画面とみなして 4:3 にする", () => {
    const p = mount();
    p.init();
    p.report(238);
    expect(p.height()).toBe(`${PANEL_INITIAL_HEIGHT}px`);
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("480px");
  });

  it("小さい側の反響が 2 回以上続いたら、枠は縮まず、時間切れで 4:3 にする", () => {
    const p = mount();
    p.init();
    p.report(238);
    p.report(238);
    p.report(236);
    expect(p.height()).toBe(`${PANEL_INITIAL_HEIGHT}px`);
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("480px");
  });

  it("利用者が決めた高さは画面の申告より優先し、初期化の文脈にも使う", () => {
    const p = mount({ savedHeight: 500 });
    p.init();
    p.report(300);
    p.wait(PANEL_REPORT_WAIT_MS);
    expect(p.height()).toBe("500px");
  });
});

describe("取っ手", () => {
  it("上下キーの連打は、最後から 400ms 後に 1 回だけ残す。キーはエディタへ渡さない", () => {
    const onHeightChange = vi.fn();
    const p = mount({ savedHeight: 300, onHeightChange });
    const handle = p.container.querySelector("[data-test=panelResizeHandle]") as HTMLElement;
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    fireEvent.keyDown(handle, { key: "Backspace" });
    expect(p.height()).toBe("348px");
    expect(onHeightChange).not.toHaveBeenCalled();
    p.wait(399);
    expect(onHeightChange).not.toHaveBeenCalled();
    p.wait(1);
    expect(onHeightChange).toHaveBeenCalledTimes(1);
    expect(onHeightChange).toHaveBeenCalledWith(348);
    expect(outer).not.toHaveBeenCalled();
  });

  it("ダブルクリックと Home は画面に任せる（null）", () => {
    const onHeightChange = vi.fn();
    const p = mount({ savedHeight: 300, onHeightChange });
    const handle = p.container.querySelector("[data-test=panelResizeHandle]") as HTMLElement;
    fireEvent.keyDown(handle, { key: "Home" });
    fireEvent.doubleClick(handle);
    expect(onHeightChange).toHaveBeenNthCalledWith(1, null);
    expect(onHeightChange).toHaveBeenNthCalledWith(2, null);
  });
});
