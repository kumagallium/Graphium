// @vitest-environment jsdom
// ノートのチャット（右パネル）の失敗の見せ方のテスト。
// ノートに紐づかないチャットと同じ部品（理由 1 行・くわしく・ボタン 1 つ）で出ること、
// 送り直しで発言が二重にならないこと、新しく送ると失敗の表示が消えることを確かめる。

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { LocaleProvider, t } from "../../i18n";
import { AiAssistantProvider, aiErrorInfoOf, useAiAssistant, type AiErrorInfo } from "./store";
import { AiAssistantPanel, AiChatFailure } from "./panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

// jsdom には scrollIntoView が無い（パネルが新着で自動スクロールする）
Element.prototype.scrollIntoView = () => {};

describe("AiChatFailure（ノートのチャットの失敗）", () => {
  const renderFailure = (error: string, info: AiErrorInfo | null, onRetry?: () => void) =>
    render(
      <LocaleProvider>
        <AiChatFailure error={error} info={info} onRetry={onRetry} />
      </LocaleProvider>,
    );

  it("つながらない失敗は種類ごとの理由と、閉じた「くわしく」と、もう一度送るボタンを出す（記録の一覧は出ない）", () => {
    const onRetry = vi.fn();
    const { container } = renderFailure("Cannot connect to API: bad port", { raw: "Cannot connect to API: bad port" }, onRetry);
    expect(screen.getByText(t("chatFailure.unreachable"))).toBeTruthy();
    expect(screen.queryByText(t("chatFailure.hitsHeading"))).toBeNull();
    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain("Cannot connect to API: bad port");
    fireEvent.click(screen.getByRole("button", { name: t("chatFailure.retry") }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("コードがあるときは言い換えた文言を 1 行目に出す", () => {
    renderFailure("利用上限の文言", { code: "CHATGPT_PLAN_LIMIT_REACHED", raw: "429" }, () => {});
    expect(screen.getByText("利用上限の文言")).toBeTruthy();
  });

  it("未設定・認証の失敗は、もう一度送るでなく AI の設定を開くボタンを出し、設定を開く", () => {
    const opened: unknown[] = [];
    const listener = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener("graphium-open-settings", listener);
    try {
      renderFailure("AI が未設定です", { code: "NO_MODEL_REGISTERED" }, () => {});
      expect(screen.queryByRole("button", { name: t("chatFailure.retry") })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: t("chatFailure.openAiSettings") }));
      expect(opened).toEqual([{ tab: "ai" }]);
    } finally {
      window.removeEventListener("graphium-open-settings", listener);
    }
  });

  it("送り直せないとき（onRetry なし）はボタンを出さない", () => {
    renderFailure("エディタの準備ができていません", null);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

/** 会話を作って失敗を立てる（パネルが読む store を直接動かす） */
function Seed({ lastRole, info }: { lastRole: "user" | "assistant"; info?: AiErrorInfo | null }) {
  const ai = useAiAssistant();
  useEffect(() => {
    ai.addMessage({ role: "user", content: "Q1", timestamp: "t" }, "c1");
    if (lastRole === "assistant") ai.addMessage({ role: "assistant", content: "A1", timestamp: "t" });
    // info: null は「送る前に止まった失敗」（固定の文だけで、元のメッセージが無い）
    if (info === null) ai.setError("エディタの準備ができていません");
    else ai.setError("AI につながりませんでした", info ?? { raw: "fetch failed" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function renderPanel(lastRole: "user" | "assistant", onSubmit = vi.fn(), info?: AiErrorInfo | null) {
  let store: ReturnType<typeof useAiAssistant> | null = null;
  function Probe() {
    store = useAiAssistant();
    return null;
  }
  render(
    <LocaleProvider>
      <AiAssistantProvider>
        <Seed lastRole={lastRole} info={info} />
        <Probe />
        <AiAssistantPanel onSubmit={onSubmit} />
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  return { onSubmit, getStore: () => store! };
}

describe("AiAssistantPanel の失敗表示", () => {
  it("最後の発言が質問なら、同じ質問を最後の位置から送り直す（rewindIndex で置き換わるので発言は二重にならない）", () => {
    const { onSubmit } = renderPanel("user");
    fireEvent.click(screen.getByRole("button", { name: t("chatFailure.retry") }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [question, , , rewindIndex] = onSubmit.mock.calls[0];
    expect(question).toBe("Q1");
    expect(rewindIndex).toBe(0);
  });

  it("最後の発言が回答なら送り直しボタンは出さない", () => {
    renderPanel("assistant");
    expect(screen.getByText(t("chatFailure.unreachable"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("chatFailure.retry") })).toBeNull();
  });

  it("送る前に止まった失敗（元のメッセージなし）では、前の質問を送り直すボタンを出さない", () => {
    renderPanel("user", vi.fn(), null);
    expect(screen.getByText("エディタの準備ができていません")).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("chatFailure.retry") })).toBeNull();
  });

  it("aiErrorInfoOf は既知のコードと元のメッセージを取り出す（未知のコードは落とす）", () => {
    expect(aiErrorInfoOf(Object.assign(new Error("401 Unauthorized"), { code: "INVALID_API_KEY" }))).toEqual({
      code: "INVALID_API_KEY",
      raw: "401 Unauthorized",
    });
    expect(aiErrorInfoOf(Object.assign(new Error("boom"), { code: "NOT_A_REAL_CODE" }))).toEqual({ raw: "boom" });
  });

  it("失敗の表示は setError(null) で消える（新しく送るときに呼ばれる）", () => {
    const { getStore } = renderPanel("user");
    expect(screen.getByText(t("chatFailure.unreachable"))).toBeTruthy();
    act(() => getStore().setError(null));
    expect(screen.queryByText(t("chatFailure.unreachable"))).toBeNull();
    expect(getStore().errorInfo).toBeNull();
  });
});
