// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../i18n";
import { __resetAiGateForTest, INDEX_WAIT_TIMEOUT_MS, setAiGateIndexes } from "./ai-gate";
import { quoteImageBlock, quoteMediaHider } from "./quote-gate";
import { getActiveProvider } from "../../lib/storage/registry";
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

describe("画像のブロックの引用", () => {
  const image = (url: string) => ({ type: "image", props: { url, name: "sem1.jpg", caption: "図 1" }, children: [] });

  it("名前・キャプション・読み取った文字だけにし、画像のデータや URL は入れない", async () => {
    const quoted = await quoteImageBlock(image("data:image/jpeg;base64,AAAA"), "500 nm");
    expect(quoted).toBe([t("aiChat.quotedImage", { name: "sem1.jpg" }), "図 1", `${t("aiChat.quotedImageText")}\n500 nm`].join("\n\n"));
  });

  it("「参照しない」の画像は、理由を出して引用しない", async () => {
    vi.spyOn(getActiveProvider(), "extractFileId").mockImplementation((url: string) => url.split(":")[1] ?? null);
    expect(await quoteImageBlock(image("m:ex"), "500 nm")).toBeNull();
    expect(alertMock).toHaveBeenCalledWith(t("trust.materialBlocked"));
    expect(await quoteImageBlock(image("m:ok"), "")).toContain("sem1.jpg");
  });
});
