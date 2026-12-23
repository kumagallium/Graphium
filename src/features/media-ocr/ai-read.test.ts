// 「参照しない」の素材を、AI の読み取りに送らない（送る直前に見る）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transcribe = vi.hoisted(() => vi.fn());
vi.mock("../paper-notes/read-service", () => ({ prepareImage: vi.fn(async () => ({})), transcribePaperPage: transcribe }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({ getMediaBlobUrl: async () => "blob:x" }) }));
const mediaIndex = vi.hoisted(() => ({ media: [] as { fileId: string; deletedAt?: string; archivedAt?: string }[] }));
vi.mock("../asset-browser/media-index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../asset-browser/media-index")>()),
  persistOcrTextPatch: vi.fn(),
  readMediaIndex: async () => mediaIndex,
}));
vi.mock("../settings/store", () => ({ getImageReadModel: () => "" }));

import { readMaterialWithAi } from "./ai-read";
import { AiReadExcludedError } from "./ai-read-errors";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

beforeEach(() => {
  mediaIndex.media = [];
  transcribe.mockReset().mockResolvedValue({ markdown: "読めた文字", model: "m" });
  vi.stubGlobal("fetch", vi.fn(async () => ({ blob: async () => new Blob([]) })));
  setAiGateIndexes({ notes: [], memos: [], media: [{ fileId: "ng", noteContexts: ["学生データ"] }, { fileId: "ok" }] });
  __setTrustFileForTest({ ...emptyTrustFile(), folders: { 学生データ: "excluded" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("readMaterialWithAi と「参照しない」", () => {
  it("外れたフォルダの画像は送らない", async () => {
    await expect(readMaterialWithAi({ fileId: "ng" }, "ja")).rejects.toBeInstanceOf(AiReadExcludedError);
    expect(transcribe).not.toHaveBeenCalled();
  });
  it("外れていない画像は読む", async () => {
    await expect(readMaterialWithAi({ fileId: "ok" }, "ja")).resolves.toMatchObject({ text: "読めた文字" });
  });
});

describe("readMaterialWithAi とゴミ箱", () => {
  const at = "2026-02-01T00:00:00.000Z";
  it("積んだ後でゴミ箱に入れた画像は送らない", async () => {
    mediaIndex.media = [{ fileId: "ok", deletedAt: at, archivedAt: at }];
    await expect(readMaterialWithAi({ fileId: "ok" }, "ja")).rejects.toBeInstanceOf(AiReadExcludedError);
    expect(transcribe).not.toHaveBeenCalled();
  });
  it("アーカイブだけの画像は読む", async () => {
    mediaIndex.media = [{ fileId: "ok", archivedAt: at }];
    await expect(readMaterialWithAi({ fileId: "ok" }, "ja")).resolves.toMatchObject({ text: "読めた文字" });
  });
});
