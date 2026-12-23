import { describe, expect, it } from "vitest";
import {
  buildWindowExtractorSystemPrompt,
  parseWindowExtractorOutput,
  sanitizeFactText,
} from "./wiki-window-extractor";

const sentences = [
  "結晶シリコン太陽電池は最も普及している太陽電池である。",
  "実験室での最高変換効率は 26.7% に達している。",
  "市販モジュールの効率はそれより低い。",
];

describe("parseWindowExtractorOutput", () => {
  it("番号の重複・範囲外を除き、引用は番号順につなぐ", () => {
    const r = parseWindowExtractorOutput("2, 1, 2, 9, 3 | 3,1,1,7 | 効率の話。", 3, sentences);
    expect(r.facts).toEqual([
      { topics: [2, 1, 3], quotes: [sentences[0], sentences[2]], text: "効率の話。" },
    ]);
    expect(r.badLines).toBe(0);
  });

  it("0 は「合うページなし」で topics が空になる", () => {
    const r = parseWindowExtractorOutput("[0] | [1] | 普及している。", 2, sentences);
    expect(r.facts[0].topics).toEqual([]);
  });

  it("形の違う行・番号の無い行は badLines に数える", () => {
    const r = parseWindowExtractorOutput("前置き\n9 | 1 | 範囲外の題\n1 | 9 | 範囲外の文\n\n1 | 1 | よい行。", 2, sentences);
    expect(r.facts).toHaveLength(1);
    expect(r.badLines).toBe(3);
  });

  it("数値が引用に無く、近くの文にそろうときは指し直す", () => {
    const r = parseWindowExtractorOutput("1 | 1 | 最高効率は 26.7% である。", 1, sentences);
    expect(r.facts[0].quotes).toEqual([sentences[1]]);
    expect(r.repaired).toBe(1);
  });

  it("書いた文の [[ ]] と先頭の記号を取り除く", () => {
    expect(sanitizeFactText("- ## [[source:x]] の話")).toBe("source:x の話");
    expect(sanitizeFactText("[[[[a]]]]")).toBe("a");
    expect(sanitizeFactText("  * ")).toBeNull();
    expect(sanitizeFactText("あ".repeat(2001))).toBeNull();
  });
});

describe("buildWindowExtractorSystemPrompt", () => {
  it("言語に合わせて指示と例を変える", () => {
    expect(buildWindowExtractorSystemPrompt("ja")).toContain("written in Japanese");
    expect(buildWindowExtractorSystemPrompt("ja")).toContain("結晶シリコン");
    expect(buildWindowExtractorSystemPrompt("en")).toContain("written in English");
    expect(buildWindowExtractorSystemPrompt("en")).not.toContain("結晶シリコン");
  });
});
