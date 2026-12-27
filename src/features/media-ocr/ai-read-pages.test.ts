// 綴じた PDF のページを AI に読ませ、素材の読みに 1 ページずつ足す
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaIndexEntry } from "../asset-browser/media-index";

const h = vi.hoisted(() => ({
  transcribe: vi.fn(),
  prepare: vi.fn(async (_b: Blob) => ({})),
  persist: vi.fn(),
  media: [] as unknown[],
  loads: 0,
  files: new Map<string, unknown>(),
  readFails: false,
}));
vi.mock("../paper-notes/read-service", () => ({ prepareImage: h.prepare, transcribePaperPage: h.transcribe }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({
  getMediaBlobUrl: async () => "blob:x",
  readAppData: async (k: string) => h.files.get(k) ?? null,
  readAppDataStrict: async (k: string) => { if (h.readFails) throw new Error("io"); return h.files.get(k) ?? null; },
  writeAppData: async (k: string, d: unknown) => { h.files.set(k, JSON.parse(JSON.stringify(d))); },
}) }));
vi.mock("../asset-browser/media-index", async (orig) => ({
  ...(await orig<typeof import("../asset-browser/media-index")>()),
  persistOcrTextPatch: h.persist,
  readMediaIndex: async () => ({ media: h.media }),
}));
vi.mock("../settings/store", () => ({ getImageReadModel: () => "" }));

import { readMaterialWithAi } from "./ai-read";
import { loadPageReadings, loadPageTextsStrict } from "../booklet/page-text-store";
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
  h.files.clear();
  h.readFails = false;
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
    expect(h.persist).toHaveBeenCalledWith("book", "[p. 1]\n前\n\n[p. 2]\n読めた", undefined, { by: "m", pageTextAt: expect.any(String) });
    expect(h.files.get("page-text-book")).toEqual({ version: 1, pages: { 1: { text: "前", by: "m" }, 2: { text: "読めた", by: "m" } } });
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
  it("索引の写しに入りきらないページも、別ファイルに残る", async () => {
    const long = "あ".repeat(99_990);
    h.media = [book({ ocrText: `[p. 1]\n${long}`, ocrTextBy: "m" })];
    await readMaterialWithAi({ fileId: "book", page: 2 }, "ja");
    expect(h.persist.mock.calls[0][1]).toBe(`[p. 1]\n${long}`);
    const pages = await loadPageReadings({ ...book(), ocrText: "", ocrTextBy: "m" } as MediaIndexEntry);
    expect(pages.get(1)).toBe(long);
    expect(pages.get(2)).toBe("読めた");
  });
  it.each([
    ["保存してある文字を読めないとき", () => { h.readFails = true; }],
    ["新しい版が書いた形のとき", () => { h.files.set("page-text-book", { version: 2 }); }],
  ])("%sは、上書きせずに失敗にする", async (_name, arrange) => {
    arrange();
    await expect(readMaterialWithAi({ fileId: "book", page: 1 }, "ja")).rejects.toThrow();
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.files.get("page-text-book") ?? {}).not.toHaveProperty("pages");
  });
  it("読んでいる間に完全に削除した PDF の文字は残さない", async () => {
    h.transcribe.mockImplementation(async () => { h.media = []; return { markdown: "読めた", model: "m" }; });
    await readMaterialWithAi({ fileId: "book", page: 1 }, "ja");
    expect(h.files.size).toBe(0);
  });
  it("別の版へ写すときの読みは、読めなければ欠けた写しで代えずに失敗にする", async () => {
    const entry = book({ ocrText: "[p. 1]\n一", ocrTextBy: "m" }) as MediaIndexEntry;
    h.files.set("page-text-book", { version: 1, pages: { 200: { text: "二百", by: "m" } } });
    expect([...(await loadPageTextsStrict(entry)).keys()]).toEqual([1, 200]);
    h.readFails = true;
    await expect(loadPageTextsStrict(entry)).rejects.toThrow();
  });
});
