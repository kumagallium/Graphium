// @vitest-environment jsdom
// 取り込み後の「AI に聞く」で作った会話は、送る前でも戻る・再読み込みで残る
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useHashRouter, type RouteActions } from "../../hooks/use-hash-router";
import { LocaleProvider } from "../../i18n";
import type { StorageProvider } from "../../lib/storage/types";
import { keepNewChatAtUrl } from "./open-new-chat";
import { StandaloneChatNav } from "./StandaloneChatNav";
import { createStandaloneChat, loadStandaloneChat } from "./store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memoryProvider(): StorageProvider {
  const data = new Map<string, unknown>();
  return {
    readAppData: async (key: string) => data.get(key) ?? null,
    writeAppData: async (key: string, value: unknown) => {
      data.set(key, value);
    },
  } as unknown as StorageProvider;
}

function actions(): RouteActions {
  return {
    openFile: vi.fn(),
    openWikiFile: vi.fn(),
    setShowNoteList: vi.fn(),
    setActiveWikiKind: vi.fn(),
    setActiveWikiView: vi.fn(),
    setActiveAssetType: vi.fn(),
    setActiveLabel: vi.fn(),
    setShowMemos: vi.fn(),
    setShowMobile: vi.fn(),
    setShowChatList: vi.fn(),
    openChatFull: vi.fn(),
    clearViews: vi.fn(),
    setPeek: vi.fn(),
  };
}

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

/** history の移動は非同期なので、popstate が届くまで待つ */
const traverse = (move: () => void) =>
  act(
    () =>
      new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        move();
      }),
  );

beforeEach(() => {
  window.history.replaceState(null, "", window.location.pathname);
});
afterEach(() => cleanup());

describe("送る前の新しい会話", () => {
  it("#chats/<id> に載り、再読み込みすると添えた参照ごと開き直せる", async () => {
    const provider = memoryProvider();
    const chat = createStandaloneChat(["n1"], ["f1"]);
    const first = renderHook(() => useHashRouter(actions(), true));
    await act(async () => {
      await keepNewChatAtUrl(provider, chat, first.result.current.navigate);
    });
    expect(window.location.hash).toBe(`#chats/${chat.id}`);
    first.unmount();

    // 読み直し: URL から復元する
    const restored = actions();
    renderHook(() => useHashRouter(restored, true));
    await waitFor(() => expect(restored.openChatFull).toHaveBeenCalledWith(chat.id));
    await expect(loadStandaloneChat(provider, chat.id)).resolves.toMatchObject({
      attachedNoteIds: ["n1"],
      attachedAssetIds: ["f1"],
    });
  });

  it("戻ってから進むと、同じ会話を開き直す", async () => {
    const provider = memoryProvider();
    const chat = createStandaloneChat(["n1"]);
    const spies = actions();
    const { result } = renderHook(() => useHashRouter(spies, true));
    act(() => result.current.navigate({ view: "notes" }));
    await act(async () => {
      await keepNewChatAtUrl(provider, chat, result.current.navigate);
    });
    await nextFrame();

    await traverse(() => window.history.back());
    expect(window.location.hash).toBe("#notes");
    await traverse(() => window.history.forward());
    expect(spies.openChatFull).toHaveBeenLastCalledWith(chat.id);
    await expect(loadStandaloneChat(provider, chat.id)).resolves.toMatchObject({ attachedNoteIds: ["n1"] });
  });

  it("一覧では仮の名前で並ぶ", async () => {
    const chats = await keepNewChatAtUrl(memoryProvider(), createStandaloneChat(["n1"]), () => {});
    render(
      <LocaleProvider>
        <StandaloneChatNav chats={chats} activeChatId={null} onSelect={() => {}} onNew={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
  });
});
