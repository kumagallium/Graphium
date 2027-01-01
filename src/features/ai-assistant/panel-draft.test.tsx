// @vitest-environment jsdom
// 右パネルのタブを替えると、チャットのパネルは外れて作り直される。書きかけの質問は残る。

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { AiAssistantProvider } from "./store";
import { AiAssistantPanel, type AttachedNote } from "./panel";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  fetchModels: async () => ({ models: [{ name: "m" }] }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});
Element.prototype.scrollIntoView = () => {};

const NOTE: AttachedNote = { id: "n1", title: "発酵の記録" };

function setup(onSubmit = vi.fn()) {
  syncLocale("en");
  const ui = (chatOpen: boolean, pendingAttachment: AttachedNote | null = null) => (
    <LocaleProvider>
      <AiAssistantProvider>
        {chatOpen && <AiAssistantPanel onSubmit={onSubmit} pendingAttachment={pendingAttachment} />}
      </AiAssistantProvider>
    </LocaleProvider>
  );
  const { rerender } = render(ui(true, NOTE));
  return { onSubmit, show: (open: boolean) => rerender(ui(open)) };
}
const box = () => document.querySelector("textarea") as HTMLTextAreaElement;

describe("チャットの書きかけ", () => {
  it("ほかのタブを見て戻っても、書きかけの質問と添えたノートが残る", () => {
    const { show } = setup();
    fireEvent.change(box(), { target: { value: "昨日との違いは" } });
    expect(screen.getByText("発酵の記録")).toBeTruthy();
    show(false);
    expect(document.querySelector("textarea")).toBeNull();
    show(true);
    expect(box().value).toBe("昨日との違いは");
    expect(screen.getByText("発酵の記録")).toBeTruthy();
  });

  it("送ったあとは残らない", async () => {
    const { show, onSubmit } = setup();
    fireEvent.change(box(), { target: { value: "昨日との違いは" } });
    await act(async () => {});
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    show(false);
    show(true);
    expect(box().value).toBe("");
    expect(screen.queryByText("発酵の記録")).toBeNull();
  });
});
