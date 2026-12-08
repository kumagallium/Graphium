// 文書の版の番号（D-12 の案 a）
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "./document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION, documentVersionFor, stampDocumentVersion } from "./document-version";

const docOf = (version: number, blocks: unknown[]) =>
  ({ version, title: "t", createdAt: "x", modifiedAt: "x", pages: [{ id: "main", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;
const para = { id: "p", type: "paragraph", props: {}, content: [], children: [] };
const box = { id: "c", type: "chart", props: { config: JSON.stringify({ chartType: "box", series: [] }) }, children: [] };

describe("stampDocumentVersion", () => {
  it("ふつうのノートは 6 のまま、受け取った文書そのものを返す（1 バイトも変えない）", () => {
    const d = docOf(6, [para]);
    const snapshot = JSON.stringify(d);
    expect(stampDocumentVersion(d)).toBe(d);
    expect(JSON.stringify(d)).toBe(snapshot);
  });

  it("足した形を含めば 7。消せば 6 に戻る。受け取った文書は書き換えない", () => {
    const d = docOf(6, [para, box]);
    const out = stampDocumentVersion(d);
    expect(out.version).toBe(MAX_DOCUMENT_VERSION);
    expect(d.version).toBe(6);
    expect(stampDocumentVersion(out)).toBe(out);
    const removed = stampDocumentVersion({ ...out, pages: [{ ...out.pages[0], blocks: [para] }] });
    expect(removed.version).toBe(BASE_DOCUMENT_VERSION);
  });

  it("6 より小さい番号（移行前の本文）と 7 より大きい番号（新しい版）は触らない", () => {
    for (const v of [1, 2, 3, 4, 5, 8, 99]) {
      const d = docOf(v, [para, box]);
      expect(stampDocumentVersion(d)).toBe(d);
    }
  });

  it("documentVersionFor は 6 か 7 だけを返す", () => {
    expect(documentVersionFor(docOf(6, [para]))).toBe(6);
    expect(documentVersionFor(docOf(6, [box]))).toBe(7);
    expect(documentVersionFor(null)).toBe(6);
  });
});
