// @vitest-environment jsdom
// モデル未登録のチャットは入力欄の代わりに接続の案内を出し、登録して戻ると読み直さずに切り替わる。

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

let models: { name: string }[] = [];
vi.mock("./api", async (orig) => ({
  ...(await orig<typeof import("./api")>()),
  fetchModels: async () => ({ models, default: null }),
}));

import { LocaleProvider } from "../../i18n";
import { AiAssistantProvider } from "./store";
import { AiAssistantPanel } from "./panel";

afterEach(() => {
  cleanup();
  models = [];
  localStorage.clear();
});
Element.prototype.scrollIntoView = () => {};

const ui = (registered: boolean) => (
  <LocaleProvider>
    <AiAssistantProvider aiAvailable={registered}>
      <AiAssistantPanel onSubmit={() => {}} />
    </AiAssistantProvider>
  </LocaleProvider>
);

describe("モデル未登録のチャット", () => {
  it("案内だけを出し、ボタンで設定の AI タブを開く", async () => {
    const opened = vi.fn();
    const listener = (e: Event) => opened((e as CustomEvent).detail);
    window.addEventListener("graphium-open-settings", listener);
    const view = render(ui(false));
    fireEvent.click(await screen.findByRole("button", { name: "Connect AI" }));
    expect(opened).toHaveBeenCalledWith({ tab: "ai" });
    expect(view.container.querySelector("textarea")).toBeNull();

    // 設定でモデルを登録して戻る（note-app がプロバイダの値を替える）
    models = [{ name: "m" }];
    view.rerender(ui(true));
    await waitFor(() => expect(view.container.querySelector("textarea")).not.toBeNull());
    expect(screen.queryByTestId("ai-setup-card")).toBeNull();
    window.removeEventListener("graphium-open-settings", listener);
  });
});
