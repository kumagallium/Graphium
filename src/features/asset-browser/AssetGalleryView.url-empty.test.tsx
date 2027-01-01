// @vitest-environment jsdom
// URL の一覧が 0 件のときの文言（検索の失敗と読めないように）

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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
    extractFileId: () => null,
    getMediaBlobUrl: async () => "",
  }),
}));

import { LocaleProvider } from "../../i18n";
import { AssetGalleryView } from "./AssetGalleryView";
import type { MediaIndex } from "./media-index";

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

afterEach(cleanup);

// 画像はあるが URL は 1 件も無い
const mediaIndex: MediaIndex = {
  version: 7,
  updatedAt: "2026-01-04T00:00:00.000Z",
  media: [
    {
      fileId: "img-1",
      name: "sample.png",
      type: "image",
      mimeType: "image/png",
      url: "https://example.test/img.png",
      thumbnailUrl: "https://example.test/img-thumb.png",
      uploadedAt: "2026-01-03T00:00:00.000Z",
      usedIn: [],
    },
  ],
};

describe("URL の一覧が 0 件", () => {
  it("「まだありません」と出し、「見つかりません」とは言わない", () => {
    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={mediaIndex}
          mediaType="url"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={async () => {}}
          onRenameMedia={async () => {}}
        />
      </LocaleProvider>,
    );
    expect(screen.getByText("No URLs yet")).toBeTruthy();
    expect(screen.queryByText("No media found")).toBeNull();
  });

  it("素材が 1 件も無くても、取り込みの案内ではなく URL の文言を出す", () => {
    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={{ ...mediaIndex, media: [] }}
          mediaType="url"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={async () => {}}
          onRenameMedia={async () => {}}
          onIntakeFiles={() => {}}
        />
      </LocaleProvider>,
    );
    expect(screen.getByText("No URLs yet")).toBeTruthy();
  });

  it("追加のボタンがあるときは、そこから入れられることも書く", () => {
    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={{ ...mediaIndex, media: [] }}
          mediaType="url"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={async () => {}}
          onRenameMedia={async () => {}}
          onAddUrlBookmark={() => {}}
          onIntakeFiles={() => {}}
        />
      </LocaleProvider>,
    );
    expect(screen.getByText(/No URLs yet\. Use “Add URL”/)).toBeTruthy();
  });
});

describe("アーカイブにある URL をもう一度追加する", () => {
  it("一覧には出ないので、アーカイブにあることを知らせる（勝手に戻さない）", async () => {
    const onAddUrlBookmark = vi.fn();
    const archived = {
      ...mediaIndex.media[0], fileId: "url-1", name: "sample page", type: "url" as const,
      url: "https://example.test/page", archivedAt: "2026-01-05T00:00:00.000Z",
    };
    render(
      <LocaleProvider>
        <AssetGalleryView
          mediaIndex={{ ...mediaIndex, media: [archived] }}
          mediaType="url"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onDeleteMedia={async () => {}}
          onRenameMedia={async () => {}}
          onAddUrlBookmark={onAddUrlBookmark}
        />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add URL" }));
    const input = document.querySelector<HTMLInputElement>('input[type="url"]')!;
    fireEvent.change(input, { target: { value: "https://example.test/page" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((await screen.findByTestId("link-notice")).textContent).toContain("archive");
    expect(onAddUrlBookmark).not.toHaveBeenCalled();
  });
});
