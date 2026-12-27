// isBlankText のテスト。
// 空白（trim() が落とすもの）と不可視の書式文字だけの文字列を「中身が無い」と判定すること、
// 文字が 1 つでもあれば「中身がある」と判定することを確認する。

import { describe, it, expect } from "vitest";
import { foldTitleSpaces, isBlankText, visibleTextLength } from "./blank-text";

describe("isBlankText", () => {
  it("空文字は中身が無い", () => {
    expect(isBlankText("")).toBe(true);
  });

  it("空白だけの文字列は中身が無い", () => {
    expect(isBlankText("   \n\t  ")).toBe(true);
  });

  it("不可視文字（ゼロ幅スペース）だけの文字列は中身が無い", () => {
    expect(isBlankText("\u200B\u200B\u200B")).toBe(true);
  });

  it("空白と不可視文字が混在していても中身が無い", () => {
    expect(isBlankText(" \u200B \u200C\n\u2060\uFEFF\u180E\u00AD ")).toBe(true);
  });

  it("不可視文字を含んでいても文字があれば中身がある", () => {
    expect(isBlankText("\u200Bhello\u200B")).toBe(false);
  });

  it("普通の文章は中身がある", () => {
    expect(isBlankText("ページの要約")).toBe(false);
  });
});

describe("visibleTextLength", () => {
  it("不可視文字を除いた長さを返す", () => {
    expect(visibleTextLength("\u200Bhello\u200B")).toBe(5);
  });

  it("不可視文字だけなら 0 を返す", () => {
    expect(visibleTextLength("\u200B\u2060\uFEFF")).toBe(0);
  });

  it("空白は取り除かない（見た目の間隔として数える）", () => {
    expect(visibleTextLength("  hello world  ")).toBe(15);
  });

  it("不可視文字だけで元の長さは 50 以上でも、見える長さは 0", () => {
    expect(visibleTextLength("\u200B".repeat(60))).toBe(0);
  });
});

describe("foldTitleSpaces", () => {
  it("改行・CRLF・CR・タブ・U+0085・U+2028・U+2029 を含む題が 1 行になる", () => {
    for (const gap of ["\n", "\r\n", "\r", "\t", "\u0085", "\u2028", "\u2029", " \r\n\r\n  "]) {
      expect(foldTitleSpaces(`前半${gap}後半`)).toBe("前半 後半");
    }
  });

  it("空白だけの題は空になる", () => {
    expect(foldTitleSpaces(" \r\n\t\u2028 ")).toBe("");
  });
});
