// @vitest-environment jsdom
// サイドピークの中の選択を「AI に聞く」とき、横のノート自身の「参照しない」を確かめる
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

// b は、素材 m1 を読むデータ表
const source = JSON.stringify({
  kind: "delimited-file",
  fileName: "m1.csv",
  fileId: "m1",
  importedAt: "t",
  options: { headerRow: 1, endRow: 3, delimiter: "comma", collapseConsecutive: false },
});
const block = (id: string) =>
  id === "b"
    ? { id, type: "dataTable", props: { source }, children: [] }
    : { id, type: "paragraph", props: {}, content: [], children: [] };
const editor = { document: [block("a"), block("b")], getBlock: (id: string) => block(id) };
vi.mock("@blocknote/react", () => ({ useBlockNoteEditor: () => editor }));
const openChat = vi.fn();
vi.mock("../ai-assistant", () => ({ useAiAssistant: () => ({ aiAvailable: true, openChat }) }));
vi.mock("../block-lifecycle", () => ({ useBlockLifecycle: () => ({ removeBlockMetadata: () => {} }) }));
const toMarkdown = vi.fn(async (..._args: unknown[]) => "選んだ本文");
vi.mock("../markdown-export/blocks-to-markdown", () => ({ blocksToMarkdown: (...args: unknown[]) => toMarkdown(...args) }));

import { LocaleProvider, t } from "../../i18n";
import { PeekNoteIdContext } from "../../lib/peek-note-id";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";
import { SelectionToolbar } from "./selection-toolbar";

const alertMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("alert", alertMock);
  setAiGateIndexes({ notes: [{ noteId: "ex" }, { noteId: "ok" }], media: [{ fileId: "m1" }], memos: [] });
  __setTrustFileForTest({ ...emptyTrustFile(), notes: { ex: "excluded" }, media: { m1: "excluded" } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

async function askFrom(peekNoteId: string | null) {
  render(
    <LocaleProvider>
      <PeekNoteIdContext.Provider value={peekNoteId}>
        <SelectionToolbar selectedBlockIds={["a", "b"]} onClear={() => {}} />
      </PeekNoteIdContext.Provider>
    </LocaleProvider>,
  );
  fireEvent.click(screen.getByLabelText(t("editor.askAi")));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("選択したブロックを AI に聞く", () => {
  it("「参照しない」のノートを横に開いているときは、理由を出してチャットに渡さない", async () => {
    await askFrom("ex");
    expect(openChat).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith(t("trust.chatBlocked"));
  });

  it.each(["ok", null])("印の無いノートとメインのノートからは、今までどおり渡す（%s）", async (peekNoteId) => {
    await askFrom(peekNoteId);
    expect(openChat).toHaveBeenCalledWith({ sourceBlockIds: ["a", "b"], quotedMarkdown: "選んだ本文" });
    expect(alertMock).not.toHaveBeenCalled();
    // 「参照しない」の素材の中身は、本文に書かせない
    const { hideMedia } = toMarkdown.mock.calls[0][2] as { hideMedia: (id: string) => boolean };
    expect([hideMedia("m1"), hideMedia("m2")]).toEqual([true, false]);
  });
});
