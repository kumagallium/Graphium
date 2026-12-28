import { describe, expect, it } from "vitest";
import { excerptFromTopicMarkdown } from "./excerpt";

describe("excerptFromTopicMarkdown", () => {
  it("見出し行と [[...]] の印を除く", () => {
    const md = "## 概要\n粉と水を継ぎ足して育てる種 [[source:n1|一節 [1] の引用]]。\n\n### 温度\n- 温度で働き方が変わる [[source:n2]]。";
    expect(excerptFromTopicMarkdown(md)).toBe("粉と水を継ぎ足して育てる種。 温度で働き方が変わる。");
  });

  it("200 文字で切る", () => {
    expect(excerptFromTopicMarkdown("あ".repeat(250))).toBe(`${"あ".repeat(200)}…`);
  });

  it("中身が無ければ空", () => {
    expect(excerptFromTopicMarkdown("# 題\n")).toBe("");
  });
});
