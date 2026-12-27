// 綴じた PDF のページを AI に読ませ、素材の読みに 1 ページずつ足す
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaIndexEntry } from "../asset-browser/media-index";

const h = vi.hoisted(() => ({
  transcribe: vi.fn(),
  prepare: vi.fn(async (_b: Blob) => ({})),
  persist: vi.fn(),
  media: [] as unknown[],
  loads: 0,
}));
vi.mock("../paper-notes/read-service", () => ({ prepareImage: h.prepare, transcribePaperPage: h.transcribe }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({ getMediaBlobUrl: async () => "blob:x" }) }));
vi.mock("../asset-browser/media-index", async (orig) => ({
  ...(await orig<typeof import("../asset-browser/media-index")>()),
  persistOcrTextPatch: h.persist,
  readMediaIndex: async () => ({ media: h.media }),
}));
vi.mock("../settings/store", () => ({ getImageReadModel: () => "" }));

import { readMaterialWithAi } from "./ai-read";
import { AiReadFullError } from "./ai-read-errors";
import { buildBookletPdf } from "../booklet/booklet-pdf";
import { releaseBookletPages } from "../booklet/page-source";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

const book = (over: Partial<MediaIndexEntry> = {}) => ({ fileId: "book", type: "pdf", booklet: { pages: 2 }, ...over });

beforeEach(() => {
  h.persist.mockReset().mockResolvedValue(undefined);
  h.prepare.mockClear();
  h.transcribe.mockReset().mockResolvedValue({ markdown: "読めた", model: "m" });
  h.media = [book()];
  h.loads = 0;
  releaseBookletPages();
  const pdf = buildBookletPdf(["one", "two!"].map((s) => ({ blob: new Blob([s]), width: 10, height: 20 })));
  vi.stubGlobal("fetch", vi.fn(async () => { h.loads += 1; return { blob: async () => pdf }; }));
  setAiGateIndexes({ notes: [], memos: [], media: [{ fileId: "book" }] });
  __setTrustFileForTest(emptyTrustFile());
});
afterEach(() => {
  vi.unstubAllGlobals();
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("readMaterialWithAi とページ", () => {
  it("そのページの写真だけを送り、続けて読むときは PDF を開き直さない", async () => {
    await readMaterialWithAi({ fileId: "book", page: 2 }, "ja");
    await readMaterialWithAi({ fileId: "book", page: 1 }, "ja");
    expect(h.prepare.mock.calls.map(([b]) => b.size)).toEqual([4, 3]);
    expect(h.loads).toBe(1);
  });
  it("前に AI が読んだページは残して足す", async () => {
    h.media = [book({ ocrText: "[p. 1]\n前", ocrTextBy: "m" })];
    await readMaterialWithAi({ fileId: "book", page: 2 }, "ja");
    expect(h.persist).toHaveBeenCalledWith("book", "[p. 1]\n前\n\n[p. 2]\n読めた", undefined, { by: "m" });
  });
  it("端末の文字認識の結果には足さず、AI の読みだけで始める", async () => {
    h.media = [book({ ocrText: "端末の読み" })];
    await readMaterialWithAi({ fileId: "book", page: 1 }, "ja");
    expect(h.persist.mock.calls[0][1]).toBe("[p. 1]\n読めた");
  });
  it("白紙のページも読み終えたと残す", async () => {
    h.transcribe.mockResolvedValue({ markdown: "", model: "m" });
    await expect(readMaterialWithAi({ fileId: "book", page: 1 }, "ja")).resolves.toBeNull();
    expect(h.persist.mock.calls[0][1]).toBe("[p. 1]");
  });
  it("残せる長さを超えるときは、黙って切らずに断る", async () => {
    h.media = [book({ ocrText: `[p. 1]\n${"あ".repeat(99_990)}`, ocrTextBy: "m" })];
    await expect(readMaterialWithAi({ fileId: "book", page: 2 }, "ja")).rejects.toBeInstanceOf(AiReadFullError);
    expect(h.persist).not.toHaveBeenCalled();
  });
});
