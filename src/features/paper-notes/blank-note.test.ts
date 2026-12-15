import { describe, it, expect } from "vitest";
import { isBlankDocument } from "./blank-note";

const p = (text = "", extra: Record<string, unknown> = {}) => ({
  type: "paragraph",
  content: text ? [{ type: "text", text, styles: {} }] : [],
  children: [],
  ...extra,
});

describe("isBlankDocument", () => {
  it("ブロックが無ければ白紙", () => {
    expect(isBlankDocument([])).toBe(true);
    expect(isBlankDocument(undefined)).toBe(true);
  });
  it("空の段落だけなら、いくつあっても白紙", () => {
    expect(isBlankDocument([p()])).toBe(true);
    expect(isBlankDocument([p(), p("  ")])).toBe(true);
    expect(isBlankDocument([{ type: "paragraph", content: [{ type: "text", text: "", styles: {} }], children: [] }])).toBe(true);
  });
  it("文字があれば白紙でない", () => {
    expect(isBlankDocument([p(), p("本文")])).toBe(false);
  });
  it("子がある段落・段落以外のブロック・文字以外の要素があれば白紙でない", () => {
    expect(isBlankDocument([p("", { children: [p()] })])).toBe(false);
    expect(isBlankDocument([{ type: "heading", content: [], children: [] }])).toBe(false);
    expect(isBlankDocument([{ type: "table", content: { type: "tableContent", rows: [] }, children: [] }])).toBe(false);
    expect(isBlankDocument([{ type: "paragraph", content: [{ type: "link", href: "x", content: [] }], children: [] }])).toBe(false);
  });
});
