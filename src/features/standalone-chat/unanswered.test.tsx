// @vitest-environment jsdom
// AI が未設定のまま送ったとき: 質問は会話に残り、設定の窓も赤い知らせも出ない。
// 設定して戻ったら、案内の「もう一度送る」で同じ質問を送り直せる。

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { AI_NOT_CONFIGURED_EVENT } from "../../lib/ai-error";
import { ChatFailureNotice } from "./ChatFailureNotice";
import { keepUnansweredChat, retryIndexOf } from "./unanswered";
import { saveStandaloneChat } from "./store";
import type { StandaloneChat } from "./types";

vi.mock("./store", () => ({
  saveStandaloneChat: vi.fn(async () => {}),
  loadStandaloneChatIndex: vi.fn(async () => []),
}));

afterEach(cleanup);

const chat: StandaloneChat = {
  id: "c1",
  messages: [{ role: "user", content: "玉ねぎの炒め時間は？", timestamp: "2026-01-01T00:00:00Z" }],
  createdAt: "2026-01-01T00:00:00Z",
  modifiedAt: "2026-01-01T00:00:00Z",
};

const source = readFileSync(join(import.meta.dirname, "../../note-app.tsx"), "utf-8");
/** note-app の 1 つの関数の中身（コメントを除く）。note-app は単体で描画できないので字面で見る */
const bodyOf = (name: string, next: string) =>
  source.slice(source.indexOf(`const ${name} = useCallback`), source.indexOf(next)).replace(/\/\/[^\n]*/g, "");

describe("AI 未設定での送信", () => {
  it("質問の入った会話を保存し、設定を開くイベントを出さない", async () => {
    const dispatched = vi.spyOn(window, "dispatchEvent");
    await keepUnansweredChat({} as never, chat);
    expect(saveStandaloneChat).toHaveBeenCalledWith({}, chat);
    const types = dispatched.mock.calls.map(([e]) => e.type);
    expect(types).not.toContain(AI_NOT_CONFIGURED_EVENT);
    expect(types).not.toContain("graphium-open-settings");
    dispatched.mockRestore();
  });

  it("送信の経路は、設定の窓と知らせを出す共通ガードを呼ばない", () => {
    const send = bodyOf("sendStandaloneChatMessage", "const handleStandaloneChatResend");
    const start = bodyOf("handleStartStandaloneChat", "const showStandaloneChatView");
    for (const body of [send, start]) {
      expect(body.length).toBeGreaterThan(100);
      expect(body).not.toContain("ensureAgentConfigured");
      expect(body).not.toContain("AI_NOT_CONFIGURED_EVENT");
    }
    expect(send).toContain("keepUnansweredChat");
  });

  const notice = (aiReady: boolean, onRetry: () => void) =>
    render(
      <LocaleProvider>
        <ChatFailureNotice kind="notConfigured" aiReady={aiReady} onRetry={onRetry} onOpenAiSettings={() => {}} />
      </LocaleProvider>,
    ).container;

  it("未設定の間は設定への案内、設定して戻ったら送り直し（赤い知らせにはしない）", () => {
    const onRetry = vi.fn();
    const before = notice(false, onRetry);
    fireEvent.click(before.querySelector("button")!);
    expect(onRetry).not.toHaveBeenCalled();
    expect(before.querySelector("[role='alert']")).toBeNull();
    cleanup();

    const after = notice(true, onRetry);
    fireEvent.click(after.querySelector("button")!);
    expect(onRetry).toHaveBeenCalled();
  });

  it("送り直す位置は残っている質問そのもの（質問は 2 件にならない）", () => {
    const index = retryIndexOf(chat.messages, "玉ねぎの炒め時間は？")!;
    expect(chat.messages.slice(0, index)).toEqual([]);
    expect(retryIndexOf(chat.messages, "別の質問")).toBeNull();
  });
});
