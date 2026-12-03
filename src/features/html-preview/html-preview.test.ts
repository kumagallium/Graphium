import { describe, expect, it } from "vitest";
import { createElement } from "react";
import {
  HTML_PREVIEW_INITIAL_HEIGHT,
  HTML_PREVIEW_MAX_CHARS,
  HTML_PREVIEW_MAX_HEIGHT,
  HTML_PREVIEW_MIN_HEIGHT,
  HTML_PREVIEW_READY_TIMEOUT_MS,
  htmlSourceFromPreChildren,
  htmlSourceOf,
  isHtmlClassName,
  isRunnableHtmlSize,
} from "./html-preview";

describe("html-preview の決め事", () => {
  it("上限・高さ・待ち時間の値", () => {
    expect(HTML_PREVIEW_MAX_CHARS).toBe(512 * 1024);
    expect([HTML_PREVIEW_INITIAL_HEIGHT, HTML_PREVIEW_MIN_HEIGHT, HTML_PREVIEW_MAX_HEIGHT]).toEqual([360, 120, 2400]);
    expect(HTML_PREVIEW_READY_TIMEOUT_MS).toBe(5000);
  });

  it("大きさの上限を超えたら動かせない", () => {
    expect(isRunnableHtmlSize("a".repeat(HTML_PREVIEW_MAX_CHARS))).toBe(true);
    expect(isRunnableHtmlSize("a".repeat(HTML_PREVIEW_MAX_CHARS + 1))).toBe(false);
  });

  it("props の source は文字列だけ読む", () => {
    expect(htmlSourceOf({ source: "<p>x</p>" })).toBe("<p>x</p>");
    expect(htmlSourceOf({ source: 1 })).toBe("");
    expect(htmlSourceOf(undefined)).toBe("");
  });

  it("対象は language-html / language-htm だけ", () => {
    expect(isHtmlClassName("language-html")).toBe(true);
    expect(isHtmlClassName("language-htm")).toBe(true);
    expect(isHtmlClassName("language-xhtml")).toBe(false);
    expect(isHtmlClassName("language-js")).toBe(false);
    expect(isHtmlClassName("language-mermaid")).toBe(false);
    expect(isHtmlClassName(undefined)).toBe(false);
  });

  it("pre の子から中身を取り出す（html / htm 以外は null）", () => {
    const code = (cls: string | undefined, text: string) => createElement("code", { className: cls }, text);
    expect(htmlSourceFromPreChildren(code("language-html", "<b>x</b>\n"))).toBe("<b>x</b>");
    expect(htmlSourceFromPreChildren(code("language-htm", "<b>x</b>"))).toBe("<b>x</b>");
    expect(htmlSourceFromPreChildren(code("language-css", "a{}"))).toBeNull();
    expect(htmlSourceFromPreChildren(code(undefined, "<b>x</b>"))).toBeNull();
  });
});
