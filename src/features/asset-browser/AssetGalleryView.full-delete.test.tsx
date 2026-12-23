// @vitest-environment jsdom
// 素材の全画面表示から削除するテスト。
//
// 対象の不変条件:
// - 全画面表示の「…」メニューの「削除」を押すと、削除確認ダイアログが出る
//   （全画面はギャラリーを早期 return で置き換えるため、以前はダイアログが描画されず何も起きなかった）
// - 確認で削除すると onDeleteMedia が呼ばれ、消えた素材の全画面表示は閉じる

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup, screen, act } from "@testing-library/react";

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} as Record<string, unknown> },
  Document: () => null,
  Page: () => null,
}));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../../base/editor", () => ({
  SandboxEditor: () => <div data-testid="fake-editor" />,
}));
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    id: "filesystem",
    extractFileId: () => null,
    getMediaBlobUrl: async () => "",
  }),
}));

import { LocaleProvider } from "../../i18n";
import { AssetGalleryView } from "./AssetGalleryView";
import type { MediaIndex, MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const PNG: MediaIndexEntry = {
  fileId: "img-1",
  name: "crumb.png",
  type: "image",
  mimeType: "image/png",
  url: "https://example.test/crumb.png",
  thumbnailUrl: "",
  uploadedAt: "2026-01-03T00:00:00.000Z",
  usedIn: [],
};

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("素材の全画面表示から削除する", () => {
  it("「…」メニューの削除で確認ダイアログが出て、確定すると削除して全画面を閉じる", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    const index: MediaIndex = { version: 7, updatedAt: "2026-01-04T00:00:00.000Z", media: [PNG] };
    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={index}
          mediaType="image"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={onDeleteMedia}
          onRenameMedia={async () => {}}
          focusFileId="img-1"
          focusFullMode
        />
      </LocaleProvider>,
    );

    // 全画面のヘッダーの「…」メニューを開いて「削除」を押す
    fireEvent.click(screen.getByLabelText("Menu"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    // 確認ダイアログが出る
    expect(screen.getByText("Delete media")).toBeTruthy();

    // 確定すると削除が呼ばれる
    const dialog = screen.getByText("Delete media").closest("div.fixed") as HTMLElement;
    const confirm = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Move to trash");
    expect(confirm).toBeTruthy();
    await act(async () => {
      fireEvent.click(confirm!);
    });
    expect(onDeleteMedia).toHaveBeenCalledWith(expect.objectContaining({ fileId: "img-1" }));

    // ダイアログは閉じ、全画面も閉じて一覧へ戻る
    expect(screen.queryByText("Delete media")).toBeNull();
    expect(screen.queryByLabelText("Menu")).toBeNull();
  });

  it("削除に失敗したら知らせて、全画面は開いたまま残す", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {
      throw new Error("disk busy");
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const index: MediaIndex = { version: 7, updatedAt: "2026-01-04T00:00:00.000Z", media: [PNG] };
    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={index}
          mediaType="image"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={onDeleteMedia}
          onRenameMedia={async () => {}}
          focusFileId="img-1"
          focusFullMode
        />
      </LocaleProvider>,
    );

    fireEvent.click(screen.getByLabelText("Menu"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByText("Delete media").closest("div.fixed") as HTMLElement;
    const confirm = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Move to trash");
    await act(async () => {
      fireEvent.click(confirm!);
    });

    expect(onDeleteMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("delete-failure").textContent).toContain("crumb.png");
    // 消えていないので全画面は残る
    expect(screen.getByLabelText("Menu")).toBeTruthy();
    errSpy.mockRestore();
  });
});
