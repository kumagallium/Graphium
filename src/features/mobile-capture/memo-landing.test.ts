import { describe, expect, it } from "vitest";
import type { MemoSourceAsset } from "./capture-store";
import { memoLanding, memoQuoteText, memoRepeatsQuote } from "./memo-landing";
import type { MemoSourceView } from "./memo-source";

const asset = (source: Omit<MemoSourceAsset, "fileId">): MemoSourceView => ({
  kind: "asset",
  assetType: source.type,
  label: "資料",
  open: { asset: { fileId: "a1", ...source } },
});
const quote = { exact: "蒸気は最初の 10 分だけ" };

describe("memoLanding", () => {
  it("PDF は、文・ページ・先頭のうち分かっているところまで", () => {
    expect(memoLanding(asset({ type: "pdf", pageNumber: 3, quote }))).toBe("quote");
    expect(memoLanding(asset({ type: "pdf", pageNumber: 3 }))).toBe("page");
    expect(memoLanding(asset({ type: "pdf" }))).toBe("top");
  });

  it("Web と文書は、引用した文があっても先頭から", () => {
    expect(memoLanding(asset({ type: "url", quote }))).toBe("top");
    expect(memoLanding(asset({ type: "document", quote }))).toBe("top");
  });

  it("段落に付けたメモでも、開くのはノート", () => {
    expect(memoLanding({ kind: "block", label: "試作 › 仕込む", open: { noteId: "n1" } })).toBe("note");
  });

  it("元が無ければ、資料とノートを言い分ける", () => {
    expect(memoLanding({ kind: "asset", assetType: "pdf", label: "PDF" })).toBe("assetMissing");
    expect(memoLanding({ kind: "note", label: "試作" })).toBe("noteMissing");
  });
});

describe("memoRepeatsQuote", () => {
  it("空白や改行の違いだけなら、引用した文が入っているとみなす", () => {
    expect(memoRepeatsQuote("蒸気は最初の\n10分だけ\n\n自分の窯でも同じ?", quote.exact)).toBe(true);
    expect(memoRepeatsQuote("自分の窯でも同じ?", quote.exact)).toBe(false);
  });

  it("10³ と 103 は別の値なので、同じ文とみなさない", () => {
    expect(memoRepeatsQuote("圧力は 103 Pa とした", "圧力は 10³ Pa とした")).toBe(false);
    expect(memoRepeatsQuote("圧力は 10³ Pa とした", "圧力は 103 Pa とした")).toBe(false);
    expect(memoRepeatsQuote("圧力は 10³ Pa とした。次も同じ?", "圧力は 10³ Pa とした")).toBe(true);
    expect(memoRepeatsQuote("体積は 5 cm3", "体積は 5 cm³")).toBe(true);
    // PDF から取った文は、上付きの前に空白が入ることがある
    expect(memoRepeatsQuote("圧力は 10³ Pa", "圧力は 10 ³ Pa")).toBe(true);
  });
});

describe("memoQuoteText", () => {
  const sourceAsset = { fileId: "f", type: "pdf" as const, quote: { exact: "Only the fi rst 10 minutes." } };
  const edited = (previousText: string) => ({ sourceAsset, editHistory: [{ editedAt: "2026-12-24T00:00:00Z", previousText }] });

  it("書き直したメモは、保存したときの整えた文を出す", () => {
    expect(memoQuoteText(edited("Only the first 10 minutes.\n\n— bread.pdf · p.2"))).toBe("Only the first 10 minutes.");
  });

  it("履歴に同じ文が無ければ、控えた文をそのまま出す", () => {
    expect(memoQuoteText(edited("自分の窯でも同じ?"))).toBe(sourceAsset.quote.exact);
    expect(memoQuoteText({ sourceAsset })).toBe(sourceAsset.quote.exact);
    expect(memoQuoteText({})).toBeNull();
  });
});
