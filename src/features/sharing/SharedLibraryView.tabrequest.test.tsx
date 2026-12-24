// @vitest-environment jsdom
// SharedLibraryView の tabRequest（左ナビの共有フォルダ行から開くタブを指定する）のテスト。
// nonce が変わったときだけ表示中のタブが切り替わる（同じタブの再押下も nonce で効く）

import { describe, it, expect, afterEach, vi } from "vitest";

// 詳細パネルはブロック registry を読み込む。pdf ビューアは jsdom に無い API
// （DOMMatrix）を要求するので、他のテストと同じく差し替える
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
import { SharedLibraryView } from "./SharedLibraryView";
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

type Req = { tab: SharedLibraryTab; nonce: number } | null;

function ui(tabRequest: Req) {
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
        tabRequest={tabRequest}
      />
    </LocaleProvider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// 題がいま見ている種類を示す（画面の中に種類のタブは並べない）
const heading = () => screen.getByRole("heading", { level: 2 }).textContent;

describe("tabRequest", () => {
  it("nonce が変わると表示中の種類が切り替わり、同じ nonce では動かさない", async () => {
    const { rerender } = render(ui(null));
    await waitFor(() => expect(heading()).toBe(t("library.tab.note")));
    rerender(ui({ tab: "knowledge", nonce: 1 }));
    await waitFor(() => expect(heading()).toBe(t("library.tab.knowledge")));
    // 同じ nonce の依頼は反映済み
    rerender(ui({ tab: "note", nonce: 1 }));
    expect(heading()).toBe(t("library.tab.knowledge"));
    rerender(ui({ tab: "note", nonce: 2 }));
    await waitFor(() => expect(heading()).toBe(t("library.tab.note")));
  });
});
