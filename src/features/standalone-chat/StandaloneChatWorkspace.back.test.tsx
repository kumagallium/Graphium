// @vitest-environment jsdom
// 狭い画面で「戻る」が 2 つ並ばない（会話の面では一覧へ戻る方だけ）
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("./StandaloneChatView", () => ({
  StandaloneChatView: ({ onBack }: { onBack?: () => void }) =>
    onBack ? <button type="button" onClick={onBack}>to-list</button> : null,
}));
vi.mock("./StandaloneChatNav", () => ({ StandaloneChatNav: () => <div data-testid="chat-nav" /> }));

import { LocaleProvider } from "../../i18n";
import { StandaloneChatWorkspace } from "./StandaloneChatWorkspace";

function stubWidth(width: number) {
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
      };
    },
  });
}

function renderWorkspace() {
  return render(
    <LocaleProvider>
      <StandaloneChatWorkspace
        chats={[]}
        activeChatId="c1"
        activeChat={null}
        loading={false}
        onSelectChat={() => {}}
        onNewChat={() => {}}
        onSend={() => {}}
        onScopeChange={() => {}}
        onBack={() => {}}
        navInSidebar
      />
    </LocaleProvider>,
  );
}

const headerBack = () => screen.queryByRole("button", { name: "← Back" });

describe("チャット画面の「戻る」", () => {
  afterEach(() => cleanup());

  it("狭い画面の会話では一覧へ戻る方だけ。一覧では見出しの「戻る」を出す", () => {
    stubWidth(500);
    renderWorkspace();
    expect(headerBack()).toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "to-list" }));
    });
    expect(headerBack()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "to-list" })).toBeNull();
  });

  it("広い画面では見出しの「戻る」を出す", () => {
    stubWidth(1400);
    renderWorkspace();
    expect(headerBack()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "to-list" })).toBeNull();
  });
});
