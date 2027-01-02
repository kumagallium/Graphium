// @vitest-environment jsdom
// 設定 → AI の「AI のルール（スキル）」の行。モデル登録済みのときだけ出し、閉じてから一覧を開く。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SettingsModal } from "./modal";

let models: unknown[] = [];

beforeEach(() => {
  // デスクトップ版の経路（モデル一覧はサーバーから読む）
  (window as unknown as Record<string, unknown>).__TAURI__ = {};
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ status: "ok", models, default: null }),
    text: async () => "{}",
  })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  models = [];
  delete (window as unknown as Record<string, unknown>).__TAURI__;
});

function open() {
  const calls: string[] = [];
  render(
    <LocaleProvider>
      <SettingsModal isOpen initialTab="ai" skillCount={2} onClose={() => calls.push("close")} onShowSkillList={() => calls.push("list")} />
    </LocaleProvider>,
  );
  return calls;
}

describe("設定 → AI のスキルの入口", () => {
  it("モデルがあれば件数を出し、閉じてから一覧を開く", async () => {
    models = [{ name: "m", provider: "openai", model: "m" }];
    const calls = open();
    fireEvent.click(await screen.findByRole("button", { name: "Open AI rules (skills)" }));
    expect(calls).toEqual(["close", "list"]);
  });

  it("モデルが 1 つも無ければ出さない", async () => {
    open();
    await waitFor(() => expect(screen.getByText("AI is not set up yet")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Open AI rules (skills)" })).toBeNull();
  });
});
