// @vitest-environment jsdom
// チャットの横の全体グラフ: 窓が狭くても出せる。まだ選んでいなければ 1024px 未満は閉じて始める
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("./StandaloneChatView", () => ({ StandaloneChatView: () => <div data-testid="chat-view" /> }));
vi.mock("./StandaloneChatNav", () => ({ StandaloneChatNav: () => <div data-testid="chat-nav" /> }));

import { LocaleProvider } from "../../i18n";
import { GRAPH_DEFAULT_OPEN_WIDTH, StandaloneChatWorkspace } from "./StandaloneChatWorkspace";

let width = 1200;
function stubWidth(w: number) {
  width = w;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const m = /min-width:\s*(\d+)px/.exec(query);
      return {
        matches: m ? width >= Number(m[1]) : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      };
    },
  });
}

function renderWorkspace() {
  return render(
    <LocaleProvider>
    <StandaloneChatWorkspace
      chats={[]}
      activeChatId={null}
      activeChat={null}
      loading={false}
      onSelectChat={() => {}}
      onNewChat={() => {}}
      onSend={() => {}}
      onScopeChange={() => {}}
      renderGraph={() => <div data-testid="chat-graph" />}
      navInSidebar
    />
    </LocaleProvider>,
  );
}

describe("チャットの横の全体グラフの出し方", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => cleanup());

  it("デスクトップ版の既定の窓（1200px）でもグラフが出る（以前は 1280px 未満で出なかった）", () => {
    stubWidth(1200);
    renderWorkspace();
    expect(screen.queryByTestId("chat-graph")).not.toBeNull();
  });

  it(`まだ選んでいなければ ${GRAPH_DEFAULT_OPEN_WIDTH}px 未満は閉じて始め、ボタンで開ける`, () => {
    stubWidth(900);
    renderWorkspace();
    expect(screen.queryByTestId("chat-graph")).toBeNull();
    const button = screen.getByRole("button", { pressed: false });
    act(() => {
      fireEvent.click(button);
    });
    expect(screen.queryByTestId("chat-graph")).not.toBeNull();
    expect(localStorage.getItem("graphium.standaloneChat.graphOpen")).toBe("1");
  });

  it("開いたことを覚えていれば、狭い窓でも開いて始める", () => {
    localStorage.setItem("graphium.standaloneChat.graphOpen", "1");
    stubWidth(900);
    renderWorkspace();
    expect(screen.queryByTestId("chat-graph")).not.toBeNull();
  });

  it("閉じたことを覚えていれば、広い窓でも閉じて始める", () => {
    localStorage.setItem("graphium.standaloneChat.graphOpen", "0");
    stubWidth(1600);
    renderWorkspace();
    expect(screen.queryByTestId("chat-graph")).toBeNull();
  });

  it("モバイルの幅（768px 未満）では出さない", () => {
    localStorage.setItem("graphium.standaloneChat.graphOpen", "1");
    stubWidth(600);
    renderWorkspace();
    expect(screen.queryByTestId("chat-graph")).toBeNull();
  });
});
