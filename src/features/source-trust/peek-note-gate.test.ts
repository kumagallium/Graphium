// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../i18n";
import { __resetAiGateForTest, setAiGateIndexes } from "./ai-gate";
import { peekNoteBlockedFromAi } from "./peek-note-gate";
import { emptyTrustFile } from "./trust-file-format";
import { __setTrustFileForTest } from "./trust-store";

const alertMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("alert", alertMock);
  setAiGateIndexes({
    notes: [
      { noteId: "ex" },
      { noteId: "ok" },
      { noteId: "page", source: "ai", wikiKind: "topic", derivedFromNotes: ["ex"] },
    ],
    media: [],
    memos: [],
  });
  __setTrustFileForTest({ ...emptyTrustFile(), notes: { ex: "excluded" } });
});
afterEach(() => {
  alertMock.mockClear();
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("横に開いたノートの選択を AI に聞く前の確認", () => {
  it("「参照しない」のノートとナレッジは止めて、理由を出す", async () => {
    expect(await peekNoteBlockedFromAi("ex")).toBe(true);
    expect(await peekNoteBlockedFromAi("wiki:page")).toBe(true);
    expect(alertMock.mock.calls).toEqual([[t("trust.chatBlocked")], [t("trust.pageBlocked")]]);
  });

  it("印の無いノートと、メインのノート（null）は何も出さずに通す", async () => {
    expect(await peekNoteBlockedFromAi("ok")).toBe(false);
    expect(await peekNoteBlockedFromAi(null)).toBe(false);
    expect(alertMock).not.toHaveBeenCalled();
  });
});
