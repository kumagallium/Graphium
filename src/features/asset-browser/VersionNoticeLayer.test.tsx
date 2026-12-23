// @vitest-environment jsdom
// VersionNoticeLayer（古い版を指す素材ブロックに重ねる印の層）のテスト。
// 文言は LocaleProvider の既定（jsdom → en）で照合する。

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    extractFileId: (url: string) => url.match(/^local-media:\/\/(.+)$/)?.[1] ?? null,
  }),
  mediaUrlForActiveProvider: (fileId: string) => `local-media://${fileId}`,
}));

let mockIndex: { media: unknown[] } | null = null;
vi.mock("./media-index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./media-index")>();
  return { ...actual, getLatestMediaIndex: () => mockIndex };
});

import { LocaleProvider } from "../../i18n";
import { VersionNoticeLayer, VERSION_CHIP_INSET, versionChipPosition } from "./VersionNoticeLayer";
import type { MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class NoopObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopObserver;

function material(fileId: string, name: string, day: number, over: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    fileId,
    name,
    type: "image",
    mimeType: "image/png",
    url: "",
    thumbnailUrl: "",
    uploadedAt: `2026-10-0${day}T09:00:00.000Z`,
    usedIn: [],
    ...over,
  };
}

const OLD = material("old", "proofing-curve.png", 1);
const NEW = material("new", "proofing-curve-v2.png", 2, { revisionOf: "old" });

function buildWrapper(blocks: { id: string }[]) {
  const root = document.createElement("div");
  for (const b of blocks) {
    const outer = document.createElement("div");
    outer.setAttribute("data-node-type", "blockOuter");
    outer.setAttribute("data-id", b.id);
    const content = document.createElement("div");
    content.className = "bn-block-content";
    content.setAttribute("data-content-type", "image");
    const pic = document.createElement("div");
    pic.className = "bn-file-block-content-wrapper";
    pic.getBoundingClientRect = () =>
      ({ top: 100, left: 50, right: 350, bottom: 300, width: 300, height: 200, x: 50, y: 100, toJSON: () => ({}) }) as DOMRect;
    content.appendChild(pic);
    outer.appendChild(content);
    root.appendChild(outer);
  }
  document.body.appendChild(root);
  return root;
}

function makeEditor(urls: Record<string, string>) {
  return {
    getBlock: (id: string) => (urls[id] ? { type: "image", props: { url: urls[id] } } : undefined),
    updateBlock: vi.fn(),
    focus: vi.fn(),
  };
}

let root: HTMLElement;

beforeEach(() => {
  mockIndex = { media: [OLD, NEW] };
});
afterEach(() => {
  cleanup();
  root?.remove();
});

function renderLayer(editor: unknown, props: Partial<React.ComponentProps<typeof VersionNoticeLayer>> = {}) {
  return render(
    <LocaleProvider>
      <VersionNoticeLayer editor={editor} wrapperEl={root} editable {...props} />
    </LocaleProvider>,
  );
}

const settle = () => new Promise((r) => setTimeout(r, 50));

describe("versionChipPosition", () => {
  it("絵の左上から内側 8px（スクロール量込みのローカル座標）", () => {
    expect(versionChipPosition({ top: 120, left: 60 }, { top: 20, left: 10 }, { top: 40, left: 5 })).toEqual({
      top: 120 - 20 + 40 + VERSION_CHIP_INSET,
      left: 60 - 10 + 5 + VERSION_CHIP_INSET,
    });
  });
});

describe("VersionNoticeLayer", () => {
  it("古い版のブロックにだけ印が出る", async () => {
    root = buildWrapper([{ id: "b1" }, { id: "b2" }]);
    renderLayer(makeEditor({ b1: "local-media://old", b2: "local-media://new" }));
    const chip = await screen.findByTestId("version-notice-chip");
    expect(chip.getAttribute("data-version-chip")).toBe("b1");
    expect(chip.textContent).toBe("Newer version");
    expect(chip.style.top).toBe(`${100 + VERSION_CHIP_INSET}px`);
    expect(chip.style.left).toBe(`${50 + VERSION_CHIP_INSET}px`);
    expect(screen.getAllByTestId("version-notice-chip")).toHaveLength(1);
  });

  it("押すと小窓が開き、差し替えると url と name を書き換えて閉じる", async () => {
    root = buildWrapper([{ id: "b1" }]);
    const editor = makeEditor({ b1: "local-media://old" });
    renderLayer(editor);
    fireEvent.click(await screen.findByTestId("version-notice-chip"));
    const dialog = await screen.findByTestId("version-notice-popover");
    expect(dialog.textContent).toContain("A newer version is available");
    expect(dialog.textContent).toContain("proofing-curve-v2.png");
    fireEvent.click(screen.getByTestId("version-swap"));
    expect(editor.updateBlock).toHaveBeenCalledWith("b1", {
      props: { url: "local-media://new", name: "proofing-curve-v2.png" },
    });
    expect(editor.focus).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("version-notice-popover")).toBeNull());
  });

  it("書き換えに失敗したら小窓に知らせを出す", async () => {
    root = buildWrapper([{ id: "b1" }]);
    const editor = makeEditor({ b1: "local-media://old" });
    editor.updateBlock.mockImplementation(() => {
      throw new Error("boom");
    });
    renderLayer(editor);
    fireEvent.click(await screen.findByTestId("version-notice-chip"));
    fireEvent.click(await screen.findByTestId("version-swap"));
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't replace it");
  });

  it("Escape と外側のクリックで閉じる", async () => {
    root = buildWrapper([{ id: "b1" }]);
    renderLayer(makeEditor({ b1: "local-media://old" }));
    const chip = await screen.findByTestId("version-notice-chip");
    fireEvent.click(chip);
    await screen.findByTestId("version-notice-popover");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("version-notice-popover")).toBeNull());
    fireEvent.click(chip);
    await screen.findByTestId("version-notice-popover");
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByTestId("version-notice-popover")).toBeNull());
  });

  it("editable=false では差し替えのボタンが無く、理由を出す", async () => {
    root = buildWrapper([{ id: "b1" }]);
    renderLayer(makeEditor({ b1: "local-media://old" }), { editable: false });
    fireEvent.click(await screen.findByTestId("version-notice-chip"));
    const dialog = await screen.findByTestId("version-notice-popover");
    expect(screen.queryByTestId("version-swap")).toBeNull();
    expect(dialog.textContent).toContain("This note can't be edited");
  });

  it("hidden のときは何も描かない", async () => {
    root = buildWrapper([{ id: "b1" }]);
    renderLayer(makeEditor({ b1: "local-media://old" }), { hidden: true });
    await settle();
    expect(root.querySelector("[data-version-chip]")).toBeNull();
  });
});
