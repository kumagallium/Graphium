// @vitest-environment jsdom
// 素材の詳細の「AI で文字にする」: 押すと写真を AI に読ませ、読みとモデル名を素材に残す
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import type { MediaIndexEntry } from "./media-index";

const aiAvailable = vi.hoisted(() => ({ value: true }));
const persistOcrTextPatch = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const transcribePaperPage = vi.hoisted(() => vi.fn());

vi.mock("../ai-assistant/store", () => ({ useOptionalAiAvailable: () => aiAvailable.value }));
vi.mock("../paper-notes/read-service", () => ({
  prepareImage: vi.fn().mockResolvedValue({ data: "x", mediaType: "image/jpeg" }),
  transcribePaperPage,
}));
vi.mock("./media-index", async (orig) => ({
  ...(await orig<typeof import("./media-index")>()),
  persistOcrTextPatch,
}));
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    getMediaBlobUrl: vi.fn().mockResolvedValue("blob:photo"),
    loadFile: vi.fn().mockResolvedValue(null),
    // 送る前に、素材がゴミ箱に入っていないか一覧で確かめる
    readAppData: vi.fn().mockResolvedValue(null),
    extractFileId: () => null,
  }),
  mediaUrlForActiveProvider: (id: string) => id,
}));

import { MaterialMetadataSection } from "./material-metadata-section";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

const image = (over: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
  fileId: "img-1",
  name: "page.jpg",
  type: "image",
  mimeType: "image/jpeg",
  url: "media://img-1",
  thumbnailUrl: "",
  uploadedAt: "2026-12-22T00:00:00.000Z",
  usedIn: [],
  ...over,
});

const show = (entry: MediaIndexEntry) =>
  render(
    <LocaleProvider>
      <MaterialMetadataSection entry={entry} variant="plain" />
    </LocaleProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  aiAvailable.value = true;
  setAiGateIndexes({ notes: [], media: [], memos: [] });
  __setTrustFileForTest(emptyTrustFile());
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ blob: async () => new Blob(["x"]) }));
});
afterEach(() => {
  cleanup();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
  vi.unstubAllGlobals();
});

describe("素材の詳細の「AI で文字にする」", () => {
  it("AI をつないでいなければ出ない", () => {
    aiAvailable.value = false;
    show(image({ ocrText: "abc" }));
    expect(screen.queryByTestId("ocr-read-with-ai")).toBeNull();
  });

  it("「参照しない」の素材は送らず、理由を出す", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), media: { "img-1": "excluded" } });
    show(image({ ocrText: "abc" }));
    fireEvent.click(screen.getByTestId("ocr-read-with-ai"));
    expect((await screen.findByTestId("ocr-ai-error")).textContent).toBe(t("trust.materialBlocked"));
    expect(transcribePaperPage).not.toHaveBeenCalled();
  });

  it("押すと AI の読みとモデル名を素材に残し、読みの上にモデル名を出す", async () => {
    transcribePaperPage.mockResolvedValue({ markdown: "## Loaf 12\n- Flour 500 g", model: "Model A", fellBack: null });
    show(image({ ocrText: "L0af l2" }));
    fireEvent.click(screen.getByTestId("ocr-read-with-ai"));
    await waitFor(() => expect(persistOcrTextPatch).toHaveBeenCalled());
    expect(persistOcrTextPatch).toHaveBeenCalledWith("img-1", "## Loaf 12\n- Flour 500 g", undefined, { by: "Model A" });
    // 設定でモデルを選んでいなければ、空（高度な処理のモデルから）で頼む
    expect(transcribePaperPage.mock.calls[0][0]).toMatchObject({ modelName: "" });
    await waitFor(() => expect(screen.getByTestId("ocr-read-by").textContent).toContain("Model A"));
    expect(screen.getByText(/Flour 500 g/)).toBeTruthy();
  });

  it("読めなかったときは素材を書き換えず、失敗を出す", async () => {
    transcribePaperPage.mockRejectedValue(new Error("boom"));
    show(image({ ocrText: "端末の読み" }));
    fireEvent.click(screen.getByTestId("ocr-read-with-ai"));
    await waitFor(() => expect(screen.getByTestId("ocr-ai-error")).toBeTruthy());
    expect(persistOcrTextPatch).not.toHaveBeenCalled();
    expect(screen.getByText("端末の読み")).toBeTruthy();
  });

  it("AI が読んだ素材は、開いたときからモデル名が出る", () => {
    show(image({ ocrText: "AI の読み", ocrTextBy: "Model B" }));
    expect(screen.getByTestId("ocr-read-by").textContent).toContain("Model B");
  });
});
