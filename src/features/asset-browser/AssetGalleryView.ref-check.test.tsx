// @vitest-environment jsdom
// 素材の削除前に行う「版・個人テンプレートでの参照」の集計。
//
// 対象の不変条件:
// - 数えられなかったら、使っていない素材でも必ず確認の窓を出す
// - 数えているあいだは見えない幕だけ。長引けば「確認中」と「やめる」の窓を出し、
//   別の素材の削除を押しても対象は差し替えない

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup, screen, act } from "@testing-library/react";

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} as Record<string, unknown> },
  Document: () => null,
  Page: () => null,
}));
vi.mock("../../lib/pdfjs-config", () => ({}));
// 使用中の素材の全画面は関係グラフを描く。jsdom には canvas が無いので外す
vi.mock("./asset-graph-panel", () => ({ AssetGraphPanel: () => null, shouldShowAssetGraph: () => false }));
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

import type { ComponentProps } from "react";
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
const OTHER: MediaIndexEntry = { ...PNG, fileId: "img-2", name: "crust.png", url: "https://example.test/crust.png" };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderGallery(props: Partial<ComponentProps<typeof AssetGalleryView>>) {
  const index: MediaIndex = { version: 7, updatedAt: "2026-01-04T00:00:00.000Z", media: [PNG, OTHER] };
  render(
    <LocaleProvider>
      <AssetGalleryView
        mediaIndex={index}
        mediaType="image"
        onBack={() => {}}
        onNavigateNote={() => {}}
        onDeleteMedia={async () => {}}
        onRenameMedia={async () => {}}
        {...props}
      />
    </LocaleProvider>,
  );
}

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

async function pressDelete(index: number) {
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[index]);
  });
}

describe("素材の削除前の参照の集計", () => {
  it("数えられなかったら、使っていない素材でも確認の窓を出す", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    renderGallery({
      onDeleteMedia,
      countSnapshotRefs: async () => {
        throw new Error("read failed");
      },
      countTemplateRefs: async () => 0,
    });
    await pressDelete(0);

    expect(screen.getByText(/Couldn't check whether/)).toBeTruthy();
    expect(onDeleteMedia).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId("delete-to-trash"));
    });
    expect(onDeleteMedia).toHaveBeenCalledTimes(1);
  });

  it("長引くあいだは「確認中」の窓を出し、別の素材を押しても対象は変わらず、やめると消さない", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    let finish: (n: number) => void = () => {};
    const countSnapshotRefs = vi.fn(
      (_entry: MediaIndexEntry) => new Promise<number>((resolve) => { finish = resolve; }),
    );
    renderGallery({ onDeleteMedia, countSnapshotRefs });
    await pressDelete(0);

    // すぐには窓を出さない（幕だけ）
    expect(screen.getByTestId("delete-pending")).toBeTruthy();
    expect(screen.queryByText("Checking saved versions…")).toBeNull();

    await wait(400);
    expect(screen.getByText("Checking saved versions…")).toBeTruthy();
    await pressDelete(1);
    expect(countSnapshotRefs).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    await act(async () => {
      finish(0);
    });
    expect(screen.queryByText("Checking saved versions…")).toBeNull();
    expect(onDeleteMedia).not.toHaveBeenCalled();
  });

  it("すぐ数え終わって使っていなければ、窓を出さずに移す", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    renderGallery({ onDeleteMedia, countSnapshotRefs: async () => 0, countTemplateRefs: async () => 0 });
    await pressDelete(0);
    expect(screen.queryByText("Delete media")).toBeNull();
    expect(screen.queryByTestId("delete-pending")).toBeNull();
    expect(onDeleteMedia).toHaveBeenCalledTimes(1);
  });
});

describe("素材の一括削除の前の参照の集計", () => {
  async function selectAllAndDelete() {
    await act(async () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete 2 items" }));
    });
  }

  it("版・テンプレートだけで使う素材が混ざれば確かめる。版の走査は 1 回だけ", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    const countExtraReferencedAssets = vi.fn(async (_entries: MediaIndexEntry[]) => 1);
    renderGallery({ onDeleteMedia, countExtraReferencedAssets });
    await selectAllAndDelete();

    expect(countExtraReferencedAssets).toHaveBeenCalledTimes(1);
    expect(countExtraReferencedAssets.mock.calls[0][0]).toHaveLength(2);
    expect(screen.getByText(/used in saved versions or templates: 1/)).toBeTruthy();
    expect(onDeleteMedia).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Move to trash" }));
    });
    expect(onDeleteMedia).toHaveBeenCalledTimes(2);
  });

  it("調べられなければ確かめる", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    renderGallery({
      onDeleteMedia,
      countExtraReferencedAssets: async () => {
        throw new Error("read failed");
      },
    });
    await selectAllAndDelete();
    expect(screen.getByText(/Couldn't check whether these/)).toBeTruthy();
    expect(onDeleteMedia).not.toHaveBeenCalled();
  });

  it("どこでも使っていなければ、窓を出さずに移す", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    renderGallery({ onDeleteMedia, countExtraReferencedAssets: async () => 0 });
    await selectAllAndDelete();
    expect(screen.queryByText("Delete selected media")).toBeNull();
    expect(onDeleteMedia).toHaveBeenCalledTimes(2);
  });

  it("集計中にやめると、あとで結果が届いても消さない", async () => {
    const onDeleteMedia = vi.fn(async (_entry: MediaIndexEntry) => {});
    let finish: (n: number) => void = () => {};
    renderGallery({
      onDeleteMedia,
      countExtraReferencedAssets: () => new Promise<number>((resolve) => { finish = resolve; }),
    });
    await selectAllAndDelete();
    await wait(400);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    await act(async () => {
      finish(0);
    });
    expect(onDeleteMedia).not.toHaveBeenCalled();
  });
});
