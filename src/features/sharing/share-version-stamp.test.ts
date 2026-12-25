// 共有の写しにも、書く番号を本文から付ける（D-12 の案 a）。
// 一括の共有は読み込んだ文書（番号 6 のまま形を含むことがある）をそのまま渡すので、写しの組み立てで付ける
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
/** 段 7 の形（箱ひげ図など）を含む文書に付く番号 */
const LEVEL_7_FORM = 7;
import { prepareEntryDoc } from "./share-note";

const para = { id: "p", type: "paragraph", props: {}, content: [{ type: "text", text: "本文", styles: {} }], children: [] };
const box = { id: "c", type: "chart", props: { config: JSON.stringify({ chartType: "box", series: [] }) }, children: [] };
const docOf = (version: number, blocks: unknown[]): GraphiumDocument =>
  ({
    version,
    title: "t",
    pages: [{ id: "main", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-01T00:00:00.000Z",
  }) as unknown as GraphiumDocument;
const options = { root: "/shared", author: { name: "A", email: "a@example.com" }, hideSourceIds: "keep" } as never;

describe("prepareEntryDoc: 共有の写しの番号", () => {
  it("版 7 の形を含む文書の写しは 7（番号 6 のまま渡されても）", async () => {
    const r = await prepareEntryDoc(docOf(BASE_DOCUMENT_VERSION, [para, box]), options);
    if (!r.ok) throw new Error(r.error);
    expect(r.entryDoc.version).toBe(LEVEL_7_FORM);
  });

  it("ふつうの文書の写しは 6 のまま", async () => {
    const r = await prepareEntryDoc(docOf(BASE_DOCUMENT_VERSION, [para]), options);
    if (!r.ok) throw new Error(r.error);
    expect(r.entryDoc.version).toBe(BASE_DOCUMENT_VERSION);
  });
});
