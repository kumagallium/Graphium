// @vitest-environment jsdom
// URL の一覧が 0 件のときの文言（検索の失敗と読めないように）

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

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
