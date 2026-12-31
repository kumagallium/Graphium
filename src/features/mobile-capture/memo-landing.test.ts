import { describe, expect, it } from "vitest";
import type { MemoSourceAsset } from "./capture-store";
import { memoLanding, memoRepeatsQuote } from "./memo-landing";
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
});
