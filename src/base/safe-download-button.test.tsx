// @vitest-environment jsdom
// ダウンロードボタン: 外の URL は noopener,noreferrer つきで開き、保存先の実体はこれまでどおり開く

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { getFormattingToolbarItems } from "@blocknote/react";
import { LocaleProvider } from "../i18n";
import { AiAssistantProvider } from "../features/ai-assistant/store";
import { LabelStoreProvider } from "../features/context-label/store";
import { LinkStoreProvider } from "../features/block-link/store";
import { SandboxEditor } from "./editor";
import { openDownloadUrl, withSafeDownloadButton, SafeFileDownloadButton } from "./safe-download-button";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as any;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const spyOpen = () => vi.spyOn(window, "open").mockImplementation(() => null);

describe("openDownloadUrl", () => {
  it("外の URL は noopener,noreferrer つきで開く", () => {
    const open = spyOpen();
    openDownloadUrl("https://example.com/a.pdf");
    expect(open.mock.calls).toEqual([["https://example.com/a.pdf", "_blank", "noopener,noreferrer"]]);
  });

  it("保存先の実体とアプリ自身の URL は、これまでどおり", () => {
    const open = spyOpen();
    openDownloadUrl("blob:http://localhost/abc");
    openDownloadUrl("data:image/png;base64,AA==");
    openDownloadUrl("/api/storage/media/x1");
    expect(open.mock.calls.map((c) => c.length)).toEqual([1, 1, 1]);
  });

  it("ほかの形の URL は開かない", () => {
    const open = spyOpen();
    for (const url of ["javascript:alert(1)", "file:///etc/hosts", "smb://host/share"]) openDownloadUrl(url);
    expect(open).not.toHaveBeenCalled();
  });
});

describe("書式ツールバー", () => {
  it("既定のダウンロードボタンを差し替える", () => {
    const items = withSafeDownloadButton(getFormattingToolbarItems());
    const item = items.find((i) => i.key === "fileDownloadButton")!;
    expect(item.type).toBe(SafeFileDownloadButton);
    expect(items).toHaveLength(getFormattingToolbarItems().length);
  });

  it("ファイルのブロックを選ぶと同じ文言のボタンが出て、外の URL は noopener つきで開く", async () => {
    const open = spyOpen();
    let editor: any = null;
    await act(async () => {
      render(
        <LocaleProvider>
          <AiAssistantProvider>
            <LabelStoreProvider>
              <LinkStoreProvider>
                <SandboxEditor
                  initialContent={[{ type: "file", props: { url: "https://example.com/a.bin", name: "a.bin" } }] as any}
                  onEditorReady={(e) => (editor = e)}
                />
              </LinkStoreProvider>
            </LabelStoreProvider>
          </AiAssistantProvider>
        </LocaleProvider>,
      );
    });
    await act(async () => {
      editor.focus();
      editor.setTextCursorPosition(editor.document[0], "start");
      const { view } = editor._tiptapEditor;
      const { NodeSelection } = await import("prosemirror-state");
      let at = -1;
      view.state.doc.descendants((node: any, pos: number) => {
        if (node.type.name === "file") at = pos;
      });
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at - 1)));
    });
    const button = await waitFor(() => {
      const found = document.querySelector('[data-test="fileDownload"]');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(button.getAttribute("aria-label")).toBe("Download file");
    await act(async () => {
      fireEvent.click(button);
    });
    expect(open).toHaveBeenCalledWith("https://example.com/a.bin", "_blank", "noopener,noreferrer");
  });
});
