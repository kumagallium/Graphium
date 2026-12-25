// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../i18n";
import { __resetAiGateForTest, INDEX_WAIT_TIMEOUT_MS, setAiGateIndexes } from "./ai-gate";
import { quoteMediaHider } from "./quote-gate";
import { emptyTrustFile } from "./trust-file-format";
import { __setTrustFileForTest } from "./trust-store";

const dataTable = (fileId: string, children: unknown[] = []) => ({
  type: "dataTable",
  props: {
    source: JSON.stringify({
      kind: "delimited-file",
      fileName: "log.csv",
      fileId,
      importedAt: "t",
      options: { headerRow: 1, endRow: 3, delimiter: "comma", collapseConsecutive: false },
    }),
  },
  children,
});
const meeting = (fileId: string) => ({ type: "meetingTranscript", props: { fileId }, children: [] });
const step = (children: unknown[]) => ({ type: "step", props: {}, children });
const alertMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("alert", alertMock);
  setAiGateIndexes({ notes: [], media: [{ fileId: "ex" }, { fileId: "ok" }], memos: [] });
  __setTrustFileForTest({ ...emptyTrustFile(), media: { ex: "excluded" } });
});
afterEach(() => {
  alertMock.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("引用にするブロックの、中身を書かない素材", () => {
  it.each([
    ["データ表", [dataTable("ex")]],
    ["ステップの中の録音", [step([meeting("ex")])]],
    ["データ表の子", [dataTable("ok", [meeting("ex")])]],
  ])("「参照しない」の素材だけ書かない: %s", async (_name, blocks) => {
    const hide = await quoteMediaHider(blocks);
    expect([hide!("ex"), hide!("ok")]).toEqual([true, false]);
  });

  it("素材を描くブロックが無ければ、索引を読み終えていなくても待たない", async () => {
    setAiGateIndexes({ notes: null });
    const hide = await quoteMediaHider([step([{ type: "paragraph", content: [], children: [] }]), dataTable(""), null]);
    expect(hide!("ex")).toBe(false);
    expect(alertMock).not.toHaveBeenCalled();
  });

  it("印を確かめられなかったら、理由を出して引用しない", async () => {
    vi.useFakeTimers();
    setAiGateIndexes({ notes: null });
    const hider = quoteMediaHider([dataTable("ok")]);
    await vi.advanceTimersByTimeAsync(INDEX_WAIT_TIMEOUT_MS + 1);
    expect(await hider).toBeNull();
    expect(alertMock.mock.calls).toEqual([[t("trust.loadFailed")]]);
  });
});
