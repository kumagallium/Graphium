// @vitest-environment jsdom
// 空ノートの「AI に頼む」で開いたチャットは、入力欄にカーソルがある。

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
// モデル未登録だと入力欄の代わりに接続の案内が出るので、登録済みにしておく
vi.mock("./api", async (orig) => ({
  ...(await orig<typeof import("./api")>()),
  fetchModels: async () => ({ models: [{ name: "m" }], default: null }),
}));

import { LocaleProvider } from "../../i18n";
import { AiAssistantProvider } from "./store";
import { AiAssistantPanel } from "./panel";

afterEach(cleanup);
// jsdom には scrollIntoView が無い（パネルが新着で自動スクロールする）
Element.prototype.scrollIntoView = () => {};

describe("チャットの入力欄へのフォーカス", () => {
  it("要求があれば入力欄にカーソルを置き、受け取ったことを返す", async () => {
    const consumed = vi.fn();
    const { container } = render(
      <LocaleProvider>
        <AiAssistantProvider>
          <AiAssistantPanel onSubmit={() => {}} pendingFocus onPendingFocusConsumed={consumed} />
        </AiAssistantProvider>
      </LocaleProvider>,
    );
    await waitFor(() => expect(document.activeElement).toBe(container.querySelector("textarea")));
    expect(consumed).toHaveBeenCalled();
  });
});
