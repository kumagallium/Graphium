// @vitest-environment jsdom
// 横に開いたノートの配線: 「/画像」で入れた直後は下の段落から打てる・ファイルの行の名前を押すと素材が開く。

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

const picker = vi.hoisted(() => ({ open: new Map<any, (type: string) => void>() }));
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../asset-browser/slash-menu-items", async (original) => {
  const actual = await original<typeof import("../asset-browser/slash-menu-items")>();
  return {
    ...actual,
    setMediaPickerCallback: (editor: any, fn: any) => {
      if (fn) picker.open.set(editor, fn);
      actual.setMediaPickerCallback(editor, fn);
    },
  };
});
vi.mock("../asset-browser/MediaPickerModal", () => ({
  MediaPickerModal: ({ onSelect }: any) => (
    <button
      type="button"
      onClick={() => onSelect({ fileId: "IMG", name: "a.png", type: "image", url: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }, "embed", "embed")}
    >
      pick-stub
    </button>
  ),
}));
vi.mock("../../lib/storage/registry", async (original) => ({
  ...(await original<object>()),
  getActiveProvider: () => ({
    extractFileId: (url: string) => url.match(/^local-media:\/\/(.+)$/)?.[1] ?? null,
    getMediaBlobUrl: async () => "blob:x",
    saveFile: async () => {},
    loadFile: async () => null,
  }),
}));

import { LocaleProvider } from "../../i18n";
import { AiAssistantProvider } from "../ai-assistant/store";
import { setupClipDom } from "../block-lifecycle/editor-clip.test-helpers";
import { SidePeek } from "./side-peek";

beforeAll(() => {
  setupClipDom();
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener() {},
    removeEventListener() {},
  })) as any;
});
afterEach(cleanup);

const T = "2026-01-01T00:00:00Z";
const line = (id: string, value: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text: value, styles: {} }], children: [] });
const doc = {
  version: 2,
  title: "Peek",
  createdAt: T,
  modifiedAt: T,
  pages: [
    {
      id: "main",
      title: "Peek",
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
      blocks: [line("a", "BODY-A"), { id: "f", type: "file", props: { url: "local-media://DOC", name: "review.pdf" }, children: [] }, line("z", "Z")],
    },
  ],
} as any;
const entry = { fileId: "DOC", name: "review.pdf", type: "pdf", url: "local-media://DOC", uploadedAt: T, usedIn: [] };

it("「/画像」で入れた下の段落にカーソルがあり、ファイルの行の名前を押すと素材が開く", async () => {
  const openMaterial = vi.fn();
  render(
    <LocaleProvider>
      <AiAssistantProvider>
        <SidePeek
          noteId="peek"
          cachedDoc={doc}
          onClose={() => {}}
          onNavigate={() => {}}
          onOpenNoteInPeek={() => {}}
          onOpenMaterialPeek={openMaterial}
          mediaIndex={{ version: 1, updatedAt: T, media: [entry] } as any}
          files={[]}
          onRefreshFiles={() => {}}
        />
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  const name = await vi.waitFor(() => {
    const el = document.querySelector("[data-side-peek] .bn-file-name");
    expect(el).toBeTruthy();
    expect(picker.open.size).toBeGreaterThan(0);
    return el!;
  });

  const [editor, open] = Array.from(picker.open).pop()!;
  act(() => {
    editor.setTextCursorPosition("a", "end");
    open("image");
  });
  fireEvent.click(await screen.findByText("pick-stub"));
  const blocks = editor.document;
  expect(blocks.map((b: any) => b.type).slice(0, 4)).toEqual(["paragraph", "image", "paragraph", "file"]);
  expect(editor.getTextCursorPosition().block.id).toBe(blocks[2].id);

  fireEvent.click(name.isConnected ? name : document.querySelector("[data-side-peek] .bn-file-name")!);
  await vi.waitFor(() => expect(openMaterial).toHaveBeenCalledWith(entry));
});
