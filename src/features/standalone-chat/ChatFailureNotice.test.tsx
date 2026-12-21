// @vitest-environment jsdom
// 失敗の案内: 理由 1 行・記録（最大 3 件・0 件なら何も出さない）・ボタン 1 つ（種類で決まる）

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, render, fireEvent } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "@/i18n";
import { ChatFailureNotice } from "./ChatFailureNotice";

const hits = ["a", "b", "c", "d"].map((id) => ({ id, title: `ノート ${id}` }));

function setup(props: Partial<React.ComponentProps<typeof ChatFailureNotice>>) {
  const onRetry = vi.fn();
  const onOpenAiSettings = vi.fn();
  const onOpenHit = vi.fn();
  const utils = render(
    <LocaleProvider>
      <ChatFailureNotice
        kind="unreachable"
        onRetry={onRetry}
        onOpenAiSettings={onOpenAiSettings}
        onOpenHit={onOpenHit}
        {...props}
      />
    </LocaleProvider>,
  );
  const buttons = () => Array.from(utils.container.querySelectorAll("button")).map((b) => b.textContent);
  return { ...utils, onRetry, onOpenAiSettings, onOpenHit, buttons };
}

beforeEach(() => syncLocale("ja"));
afterEach(cleanup);

describe("ChatFailureNotice", () => {
  it("つながらない・上限・不明は「もう一度送る」だけ", () => {
    for (const kind of ["unreachable", "limit", "unknown"] as const) {
      const s = setup({ kind });
      expect(s.buttons()).toEqual(["もう一度送る"]);
      cleanup();
    }
  });

  it("未登録・認証は「AI の設定を開く」だけ", () => {
    for (const kind of ["notConfigured", "auth"] as const) {
      const s = setup({ kind });
      expect(s.buttons()).toEqual(["AI の設定を開く"]);
      cleanup();
    }
  });

  it("ハンドラが無ければボタンなし。title があれば 1 行目に出す", () => {
    const s = setup({ kind: "limit", title: "利用上限です", onRetry: undefined });
    expect(s.buttons()).toEqual([]);
    expect(s.container.textContent).toContain("利用上限です");
  });

  it("記録は最大 3 件。押すと onOpenHit", () => {
    const s = setup({ hits });
    expect(s.container.textContent).toContain("同じ言葉で見つかった記録");
    const rows = s.buttons().filter((t) => t?.startsWith("ノート"));
    expect(rows).toHaveLength(3);
    fireEvent.click(s.getByText("ノート a"));
    expect(s.onOpenHit).toHaveBeenCalledWith("a");
  });

  it("生のエラー文は「くわしく」の中（閉じた状態）に入る。空・理由と同じなら出さない", () => {
    const s = setup({ kind: "unreachable", raw: "TypeError: Failed to fetch" });
    const details = s.container.querySelector("details") as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("くわしく");
    expect(details.querySelector("pre")?.textContent).toBe("TypeError: Failed to fetch");
    cleanup();
    expect(setup({ kind: "unreachable", raw: "  " }).container.querySelector("details")).toBeNull();
    cleanup();
    expect(
      setup({ kind: "limit", title: "利用上限です", raw: "利用上限です" }).container.querySelector("details"),
    ).toBeNull();
  });

  it("記録が 0 件・未指定なら見出しも出さない", () => {
    expect(setup({ hits: [] }).container.textContent).not.toContain("同じ言葉");
    cleanup();
    expect(setup({}).container.textContent).not.toContain("同じ言葉");
  });
});
