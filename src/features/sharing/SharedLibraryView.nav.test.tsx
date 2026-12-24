// @vitest-environment jsdom
// SharedLibraryView の左ナビ連携（onNavStateChange）のテスト。
// scopeRequest は loadEntries を渡すと multiFolder が false になるため、ここでは扱わない

import { describe, it, expect, afterEach, vi } from "vitest";

// 詳細パネルはブロック registry を読み込む。pdf ビューアは jsdom に無い API を要求するので差し替える
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../../base/editor", () => ({
  SandboxEditor: () => <div data-testid="fake-editor" />,
}));

import { render, cleanup, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import { SharedLibraryView, type SharedLibraryNavState } from "./SharedLibraryView";
import type { SharedLibraryTab } from "./SharedLibraryTable";
import type { SharedLibraryLoadResult } from "./shared-library-loader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const EMPTY: SharedLibraryLoadResult = {
  entries: {
    note: [],
    knowledge: [],
    reference: [],
    "data-manifest": [],
    template: [],
    report: [],
    comment: [],
    proposal: [],
  },
  errors: {},
};

const NOOP_ASYNC = async () => {};

type Props = {
  tabRequest?: { tab: SharedLibraryTab; nonce: number } | null;
  onNavStateChange?: (state: SharedLibraryNavState) => void;
};

function ui(props: Props) {
  return (
    <LocaleProvider>
      <SharedLibraryView
        sharedRoot="/tmp/shared-root"
        currentIdentity={null}
        onForkNote={NOOP_ASYNC}
        onForkKnowledge={NOOP_ASYNC}
        onUnshare={NOOP_ASYNC}
        onBack={() => {}}
        loadEntries={async () => EMPTY}
        {...props}
      />
    </LocaleProvider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("種類の切り替え", () => {
  it("画面の中に種類のタブを並べない（切り替えは左ナビが持つ）", async () => {
    const onNavStateChange = vi.fn();
    render(ui({ onNavStateChange }));
    await waitFor(() => expect(onNavStateChange).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: new RegExp(`^${t("library.tab.knowledge")}`) })).toBeNull();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t("library.tab.note"));
  });
});

describe("onNavStateChange", () => {
  it("最初の種類（note）と件数で呼ばれる", async () => {
    const onNavStateChange = vi.fn();
    render(ui({ onNavStateChange }));
    await waitFor(() => expect(onNavStateChange).toHaveBeenCalled());
    const state = onNavStateChange.mock.calls[0][0] as SharedLibraryNavState;
    expect(state.tab).toBe("note");
    expect(state.counts.note).toBe(0);
    expect(state.scope).toBeNull();
    expect(Array.isArray(state.folders)).toBe(true);
  });

  it("tabRequest で種類が替わると、その種類で呼ばれる", async () => {
    const onNavStateChange = vi.fn();
    const { rerender } = render(ui({ onNavStateChange, tabRequest: null }));
    await waitFor(() => expect(onNavStateChange).toHaveBeenCalled());
    rerender(ui({ onNavStateChange, tabRequest: { tab: "knowledge", nonce: 1 } }));
    await waitFor(() => {
      const last = onNavStateChange.mock.calls[onNavStateChange.mock.calls.length - 1][0] as SharedLibraryNavState;
      expect(last.tab).toBe("knowledge");
    });
  });
});
