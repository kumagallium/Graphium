// PDF を指す URL（arXiv など）を、翻訳・手順の抽出・ナレッジ化が PDF として読み直すこと
import { t } from "../i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const URL_PDF = "https://arxiv.org/pdf/1706.03762";
const TEXT = "Attention is all you need. ".repeat(10);
vi.mock("../features/wiki/pdf-text-extractor", () => ({
  capForSingleCall: (text: string) => text,
  extractPdfText: vi.fn(async () => ({ text: TEXT, title: "Attention", pageCount: 2 })),
}));

import { ingestUrlToProv } from "../features/url-to-prov/prov-ingester-api";
import { ingestFromUrl } from "../features/wiki/wiki-service";

const sent: { path: string; body?: any }[] = [];
let pageError: object = { error: "pdf", code: "PDF_URL" };
beforeEach(() => {
  sent.length = 0;
  pageError = { error: "pdf", code: "PDF_URL" };
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    sent.push({ path: input, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (input.includes("/pdf-proxy")) return new Response("%PDF", { status: 200 });
    if (input.endsWith("/fetch-url") || input.endsWith("/ingest-url")) return Response.json(pageError, { status: 400 });
    return Response.json({ wikis: [], title: "t", blocks: [{}], model: "m" });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("PDF を指す URL", () => {
  it("手順の抽出は PDF の口へ本文を送り、出典は URL のまま", async () => {
    const result = await ingestUrlToProv(URL_PDF, "ja");
    expect(result.sourceUrl).toBe(URL_PDF);
    expect(sent[1].path).toContain(`/url/pdf-proxy?url=${encodeURIComponent(URL_PDF)}`);
    expect(sent[2].path).toContain("/prov/ingest-pdf");
    expect(sent[2].body.text).toContain("Attention is all you need");
  });

  it("ナレッジ化も PDF として読み、出典の id は url: のまま", async () => {
    const result = await ingestFromUrl(URL_PDF, [], "ja", "schema");
    expect(result.sourceText).toBe(TEXT);
    expect(sent[2].body.noteId).toBe(`url:${URL_PDF}`);
  });

  it("PDF 以外の失敗はそのまま投げ、PDF を取りに行かない", async () => {
    pageError = { error: "This host is not allowed" };
    await expect(ingestUrlToProv(URL_PDF, "ja")).rejects.toThrow("not allowed");
    // 知見の取り込みは、英語の生の文でなく短い説明にして投げる（url-fetch-error.ts）
    await expect(ingestFromUrl(URL_PDF, [], "ja", "schema")).rejects.toThrow(t("ingest.urlBlocked"));
    expect(sent.some((s) => s.path.includes("pdf-proxy"))).toBe(false);
  });
});
