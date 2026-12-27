// @vitest-environment jsdom
// サイドピークの中で文字を選んで「AI に聞く」とき、横のノート自身の「参照しない」を確かめる
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const editor = {
  document: [],
  getSelection: () => ({ blocks: [{ id: "a" }] }),
  getActiveStyles: () => ({}),
  getTextCursorPosition: () => ({ block: { id: "a", type: "paragraph" } }),
};
vi.mock("@blocknote/react", async (orig) => ({
  ...(await orig<typeof import("@blocknote/react")>()),
  useBlockNoteEditor: () => editor,
  FormattingToolbar: ({ children }: { children?: unknown }) => children,
  getFormattingToolbarItems: () => [],
}));
vi.mock("../features/media-ocr", () => ({ useMediaOcrStoreOptional: () => null, ImageOcrToolbarButton: () => null }));
vi.mock("../base/script-style-button", () => ({ withScriptStyleButtons: (items: unknown) => items }));
const openChat = vi.fn();
vi.mock("../features/ai-assistant", () => ({ useAiAssistant: () => ({ aiAvailable: true, openChat }) }));

import { LocaleProvider, t } from "../i18n";
import { PeekNoteIdContext } from "../lib/peek-note-id";
import { __resetAiGateForTest, setAiGateIndexes } from "../features/source-trust/ai-gate";
import { emptyTrustFile } from "../features/source-trust/trust-file-format";
import { __setTrustFileForTest } from "../features/source-trust/trust-store";
import { NoteFormattingToolbar } from "./formatting-toolbar";

const alertMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("alert", alertMock);
  vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => " 選んだ文 " } as Selection);
  setAiGateIndexes({ notes: [{ noteId: "ex" }, { noteId: "ok" }], media: [], memos: [] });
  __setTrustFileForTest({ ...emptyTrustFile(), notes: { ex: "excluded" } });
});
afterEach(() => {
  cleanup();
  openChat.mockClear();
  alertMock.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

async function askFrom(peekNoteId: string | null) {
  render(
    <LocaleProvider>
      <PeekNoteIdContext.Provider value={peekNoteId}>
        <NoteFormattingToolbar />
      </PeekNoteIdContext.Provider>
    </LocaleProvider>,
  );
  fireEvent.click(screen.getByLabelText(t("editor.askAi")));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("選択した文字を AI に聞く", () => {
  it("「参照しない」のノートを横に開いているときは、理由を出してチャットに渡さない", async () => {
    await askFrom("ex");
    expect(openChat).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith(t("trust.chatBlocked"));
  });

  it.each(["ok", null])("印の無いノートとメインのノートからは、今までどおり渡す（%s）", async (peekNoteId) => {
    await askFrom(peekNoteId);
    expect(openChat).toHaveBeenCalledWith({ sourceBlockIds: ["a"], quotedMarkdown: "選んだ文" });
    expect(alertMock).not.toHaveBeenCalled();
  });
});
