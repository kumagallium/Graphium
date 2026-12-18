// @vitest-environment jsdom
// 選択画面: iPad で使えない接続（キーの要らない手元のモデル・ChatGPT・Copilot）の行を出さないこと
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("graphium_locale", "ja"));
import { cleanup, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../../i18n";
import { CLOUD_PROVIDERS } from "../free-providers/catalog";
import { ConnectChooserView } from "./ConnectChooserView";

afterEach(() => cleanup());

function renderChooser(over: Partial<Parameters<typeof ConnectChooserView>[0]> = {}) {
  render(
    <LocaleProvider>
      <ConnectChooserView
        cloudProviders={CLOUD_PROVIDERS}
        onPickCloud={vi.fn()}
        onPickCustom={vi.fn()}
        onOpenSignup={vi.fn()}
        onOpenComparison={vi.fn()}
        {...over}
      />
    </LocaleProvider>,
  );
}

describe("ConnectChooserView", () => {
  it("手元のモデルを選ぶ口が無ければ、その行を出さない", () => {
    renderChooser();
    expect(screen.queryByText("このパソコンで動かす")).toBeNull();
    expect(screen.getByText("API キーでつなぐ（クラウドのサービス）")).toBeTruthy();
  });

  it("口があれば行を出す", () => {
    renderChooser({ onPickLocal: vi.fn() });
    expect(screen.getByText("このパソコンで動かす")).toBeTruthy();
  });

  it("ChatGPT・Copilot の口が無ければ行を出さない", () => {
    renderChooser();
    expect(screen.queryByText("ChatGPT のプランで使う")).toBeNull();
    expect(screen.queryByText("GitHub アカウントで使う")).toBeNull();
  });
});
