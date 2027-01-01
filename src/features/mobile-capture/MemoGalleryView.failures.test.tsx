// @vitest-environment jsdom
// メモ一覧: 保存・読み込みに失敗したとき、文を失わず、0 件と取り違えないこと

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

import { LocaleProvider } from "../../i18n";
import { MemoGalleryView } from "./MemoGalleryView";
import type { CaptureEntry, CaptureIndex } from "./capture-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom は matchMedia / 各種 Observer を持たない。描画に必要な最低限を代役で埋める
if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

class NoopObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopObserver;
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= NoopObserver;

function memoEntry(n: number, createdAt: string): CaptureEntry {
  return {
    id: `memo-${n}`,
    text: `メモ本文 ${n}`,
    createdAt,
    usedIn: [],
  };
}

const INDEX: CaptureIndex = {
  version: 1,
  updatedAt: "2026-01-04T00:00:00.000Z",
  captures: [{ ...memoEntry(1, "2026-01-03T00:00:00.000Z"), noteContexts: ["old/a"] }, memoEntry(2, "2026-01-02T00:00:00.000Z")],
};
type Props = Partial<Parameters<typeof MemoGalleryView>[0]>;
const ui = (props: Props) => (
  <LocaleProvider>
    <MemoGalleryView captureIndex={INDEX} loading={false} onBack={() => {}} {...props} />
  </LocaleProvider>
);

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("メモ一覧の失敗", () => {
  it("保存できなければ入力欄を閉じず、書いた文を残す。できれば閉じる", async () => {
    let ok = false;
    render(ui({ onCreateMemo: async () => ok }));
    fireEvent.click(screen.getByRole("button", { name: /New Memo/ }));
    const box = () => document.querySelector<HTMLTextAreaElement>("textarea");
    fireEvent.change(box()!, { target: { value: "大事な文" } });
    await act(async () => {
      fireEvent.keyDown(box()!, { key: "Enter", metaKey: true });
    });
    expect(box()?.value).toBe("大事な文");
    ok = true;
    await act(async () => {
      fireEvent.keyDown(box()!, { key: "Enter", metaKey: true });
    });
    expect(box()).toBeNull();
  });

  it("読めなかったときは「ありません」と言わず、読み直しを出す", () => {
    let retried = 0;
    render(ui({ captureIndex: { ...INDEX, captures: [] }, readFailed: true, onRetryRead: () => retried++ }));
    expect(screen.queryByText(/^0/)).toBeNull();
    expect(screen.getByText(/Could not load your memos/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(retried).toBe(1);
  });
});
