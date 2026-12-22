import { describe, expect, it } from "vitest";
import { MAX_OCR_PAGES, PDF_OCR_DEFAULT_LANGS, pickPdfOcrLangs, planPdfOcrPages } from "./pdf-ocr-plan";

const body = "本文の文字がたくさんあるページ。".repeat(5);

describe("planPdfOcrPages", () => {
  it("全ページに文字の層が無い（スキャン PDF）なら全ページを読む", () => {
    expect(planPdfOcrPages(["", " ", "  \n "])).toEqual([0, 1, 2]);
  });

  it("文字の層のある論文に図だけのページが少しあっても読まない", () => {
    expect(planPdfOcrPages([body, "", body, body])).toEqual([]);
  });

  it("薄いページが半分以上なら、薄いページだけを読む（表紙だけ文字のある PDF など）", () => {
    expect(planPdfOcrPages([body, "", ""])).toEqual([1, 2]);
    expect(planPdfOcrPages([body, ""])).toEqual([1]);
  });

  it("空白は文字に数えない", () => {
    expect(planPdfOcrPages([" ".repeat(200)])).toEqual([0]);
  });

  it("上限のページ数で打ち切る", () => {
    const pages = Array.from({ length: MAX_OCR_PAGES + 10 }, () => "");
    expect(planPdfOcrPages(pages)).toHaveLength(MAX_OCR_PAGES);
    expect(planPdfOcrPages(["", "", ""], 2)).toEqual([0, 1]);
  });

  it("ページが無ければ読まない", () => {
    expect(planPdfOcrPages([])).toEqual([]);
  });
});

describe("pickPdfOcrLangs", () => {
  const english = "The present work describes the resolution of the complexes through chromatography. ".repeat(5);
  it("英字が大半なら英語だけで読む（日本語の字が少し混ざっていても）", () => {
    expect(pickPdfOcrLangs(`${english} ( 丸 , 丸 ) み`)).toBe("eng");
  });
  it("日本語の論文は日本語＋英語のまま", () => {
    expect(pickPdfOcrLangs("熱電変換材料の性能指数を測定した。".repeat(20) + english)).toBe(PDF_OCR_DEFAULT_LANGS);
  });
  it("文字が少ないページでは決めない（既定のまま）", () => {
    expect(pickPdfOcrLangs("Page 1")).toBe(PDF_OCR_DEFAULT_LANGS);
  });
});
