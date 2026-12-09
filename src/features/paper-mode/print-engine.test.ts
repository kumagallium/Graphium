// 印刷を組むエンジンの見分けと、1 ページの高さ

import { describe, expect, it } from "vitest";
import { PRINT_PAGE_CONTENT_HEIGHT_PX } from "./paper-layout";
import {
  WEBKIT_PAGE_LAYOUT_HEIGHT_PX,
  WEBKIT_PAGE_LAYOUT_WIDTH_PX,
  detectPrintEngine,
  printPageContentHeight,
} from "./print-engine";

describe("detectPrintEngine", () => {
  it("macOS のデスクトップ版（WKWebView。Safari を名乗らない）は WebKit", () => {
    expect(detectPrintEngine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe("webkit");
  });
  it("Safari は WebKit", () => {
    expect(
      detectPrintEngine(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      ),
    ).toBe("webkit");
  });
  it("Chrome・Edge（Windows の WebView2 も）は Chromium", () => {
    expect(
      detectPrintEngine(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      ),
    ).toBe("chromium");
  });
  it("Firefox とテストの jsdom は Chromium の決まりで見る", () => {
    expect(detectPrintEngine("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0")).toBe("chromium");
    expect(detectPrintEngine("Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0")).toBe("chromium");
  });
});

describe("printPageContentHeight", () => {
  it("Chromium は 267mm（約 1009px）", () => {
    expect(printPageContentHeight("chromium", 642.5)).toBe(PRINT_PAGE_CONTENT_HEIGHT_PX);
  });
  it("WebKit は A4 の紙の 1.25 倍で組む（約 744 × 1052px）", () => {
    expect(WEBKIT_PAGE_LAYOUT_WIDTH_PX).toBeCloseTo(744.1, 1);
    expect(WEBKIT_PAGE_LAYOUT_HEIGHT_PX).toBeCloseTo(1052.4, 1);
    // 本文 170mm・180mm はどちらも組む幅より狭いので同じ
    expect(printPageContentHeight("webkit", 642.5)).toBeCloseTo(1052.4, 1);
    expect(printPageContentHeight("webkit", 680.3)).toBeCloseTo(1052.4, 1);
  });
  it("WebKit で組む幅より広い文書は、縮めて刷るぶんページも高くなる", () => {
    expect(printPageContentHeight("webkit", WEBKIT_PAGE_LAYOUT_WIDTH_PX * 1.5)).toBeCloseTo(WEBKIT_PAGE_LAYOUT_HEIGHT_PX * 1.5, 6);
  });
});
