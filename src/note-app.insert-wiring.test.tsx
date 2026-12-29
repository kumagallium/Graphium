// @vitest-environment jsdom
// アプリ全体の配線: 「/画像」で入れた直後は下の段落から打てる・ファイルの行の名前を押すと横に開く。
// 中身は base/caret-after-media と features/asset-browser/file-row-open が持つ。ここは呼び忘れを防ぐ。

import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const picker = vi.hoisted(() => {
  const noop = () => {};
  class Observer {
    observe = noop;
    unobserve = noop;
    disconnect = noop;
  }
  // 外へは要求を出さない
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: /min-width/.test(media),
    media,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
  }));
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("IntersectionObserver", Observer);
  return { open: new Map<any, (type: string) => void>() };
});
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("./lib/pdfjs-config", () => ({}));
// エディタごとの「素材を選ぶ窓を開く」口を控える
vi.mock("./features/asset-browser/slash-menu-items", async (original) => {
  const actual = await original<typeof import("./features/asset-browser/slash-menu-items")>();
  return {
    ...actual,
    setMediaPickerCallback: (editor: any, fn: any) => {
      if (fn) picker.open.set(editor, fn);
      actual.setMediaPickerCallback(editor, fn);
    },
  };
});
vi.mock("./features/asset-browser/MediaPickerModal", () => ({
  MediaPickerModal: ({ onSelect }: any) => (
    <button
      type="button"
      onClick={() => onSelect({ fileId: "IMG", name: "a.png", type: "image", url: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }, "embed", "embed")}
    >
      pick-stub
    </button>
  ),
}));
vi.mock("./features/asset-browser/MaterialSidePeek", () => ({
  MaterialSidePeek: ({ entry }: any) => <div data-testid="material-peek">{entry?.name}</div>,
}));

import { LocaleProvider } from "./i18n";
import { saveMediaIndex } from "./features/asset-browser/media-index";
import { getActiveProvider } from "./lib/storage/registry";
import { NoteApp } from "./note-app";

afterEach(cleanup);

const T = "2026-01-01T00:00:00Z";

it("「/画像」で入れた下の段落にカーソルがあり、ファイルの行の名前を押すと横に開く", { timeout: 120_000 }, async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await saveMediaIndex({
    version: 1,
    updatedAt: T,
    media: [{ fileId: "DOC", name: "review.pdf", type: "pdf", url: "local-media://DOC", uploadedAt: T, usedIn: [] }],
  } as any);
  const id = await getActiveProvider().createFile("ONE", {
    version: 6,
    kind: "note",
    title: "ONE",
    createdAt: T,
    modifiedAt: T,
    pages: [
      {
        id: "main",
        title: "ONE",
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        blocks: [
          { id: "a", type: "paragraph", props: {}, content: [{ type: "text", text: "BODY-A", styles: {} }], children: [] },
          { id: "f", type: "file", props: { url: "local-media://DOC", name: "review.pdf" }, children: [] },
          { id: "z", type: "paragraph", props: {}, content: [{ type: "text", text: "Z", styles: {} }], children: [] },
        ],
      },
    ],
  } as any);
  history.replaceState(null, "", `/#note/${id}`);
  const view = render(
    <LocaleProvider>
      <NoteApp />
    </LocaleProvider>,
  );
  const name = await vi.waitFor(
    () => {
      const el = view.container.querySelector(".bn-file-name");
      expect(el).toBeTruthy();
      expect(picker.open.size).toBeGreaterThan(0);
      return el!;
    },
    { timeout: 30_000 },
  );

  fireEvent.click(name);
  expect((await screen.findByTestId("material-peek")).textContent).toBe("review.pdf");

  const [editor, open] = Array.from(picker.open).pop()!;
  act(() => {
    editor.setTextCursorPosition("a", "end");
    open("image");
  });
  fireEvent.click(await screen.findByText("pick-stub"));
  const blocks = editor.document;
  expect(blocks.map((b: any) => b.type).slice(0, 4)).toEqual(["paragraph", "image", "paragraph", "file"]);
  expect(editor.getTextCursorPosition().block.id).toBe(blocks[2].id);
  // 起動時の裏の読み込み（スキルなど）が返るのを待ってから jsdom を片付ける
  view.unmount();
  await new Promise((resolve) => setTimeout(resolve, 700));
});
