// 文書の版の番号（D-12 の案 a）
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "./document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION, documentVersionFor, stampDocumentVersion } from "./document-version";
/** 段 7 の形（箱ひげ図など）を含む文書に付く番号 */
const LEVEL_7_FORM = 7;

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
    expect(out.version).toBe(LEVEL_7_FORM);
    expect(d.version).toBe(6);
    expect(stampDocumentVersion(out)).toBe(out);
    const removed = stampDocumentVersion({ ...out, pages: [{ ...out.pages[0], blocks: [para] }] });
    expect(removed.version).toBe(BASE_DOCUMENT_VERSION);
  });

  it("6 より小さい番号（移行前の本文）と上限より大きい番号（新しい版）は触らない", () => {
    for (const v of [1, 2, 3, 4, 5, MAX_DOCUMENT_VERSION + 1, 99]) {
      const d = docOf(v, [para, box]);
      expect(stampDocumentVersion(d)).toBe(d);
    }
  });

  it("段 8 の形（python の output）を含めば 8 で書く。8 の文書から消せば 7 か 6 に戻る", () => {
    const py8 = { id: "py", type: "python", props: { code: "x", output: "{}" }, content: [], children: [] };
    const py7 = { id: "py", type: "python", props: { code: "x" }, content: [], children: [] };
    expect(stampDocumentVersion(docOf(6, [para, py8])).version).toBe(8);
    expect(stampDocumentVersion(docOf(7, [para, py8])).version).toBe(8);
    expect(stampDocumentVersion(docOf(8, [para, py7])).version).toBe(7);
    expect(stampDocumentVersion(docOf(8, [para])).version).toBe(6);
    expect(stampDocumentVersion(docOf(8, [para, py8]))).toEqual(docOf(8, [para, py8]));
    expect(documentVersionFor(docOf(6, [py8, box]))).toBe(8);
  });

  it("documentVersionFor は 6・7・8 だけを返す", () => {
    expect(documentVersionFor(docOf(6, [para]))).toBe(6);
    expect(documentVersionFor(docOf(6, [box]))).toBe(7);
    expect(documentVersionFor(null)).toBe(6);
  });
});
