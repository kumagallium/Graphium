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
    const r = parseWindowExtractorOutput("2, 1, 2, 9, 3 | 3,1,1,7 | 効率についての話である。", 3, sentences);
    expect(r.facts).toEqual([
      { topics: [2, 1, 3], quotes: [sentences[0], sentences[2]], text: "効率についての話である。" },
    ]);
    expect(r.badLines).toBe(0);
  });

  it("0 は「合うページなし」で topics が空になる", () => {
    const r = parseWindowExtractorOutput("[0] | [1] | 広く普及している装置である。", 2, sentences);
    expect(r.facts[0].topics).toEqual([]);
  });

  it("形の違う行・番号の無い行は badLines に数える", () => {
    const r = parseWindowExtractorOutput("前置き\n9 | 1 | 範囲外の題を指した行\n1 | 9 | 範囲外の文を指した行\n\n1 | 1 | これはよい形の行である。", 2, sentences);
    expect(r.facts).toHaveLength(1);
    expect(r.badLines).toBe(3);
  });

  it("数値が引用に無く、近くの文にそろうときは指し直す", () => {
    const r = parseWindowExtractorOutput("1 | 1 | 最高効率は 26.7% である。", 1, sentences);
    expect(r.facts[0].quotes).toEqual([sentences[1]]);
    expect(r.repaired).toBe(1);
  });

  it("書いた文の [[ ]] と先頭の記号を取り除く", () => {
    expect(sanitizeFactText("- ## [[source:x]] の話である")).toBe("source:x の話である");
    expect(sanitizeFactText("[[[[abcdefgh]]]]")).toBe("abcdefgh");
    expect(sanitizeFactText("短い文。")).toBeNull();
    expect(sanitizeFactText("  * ")).toBeNull();
    expect(sanitizeFactText("あ".repeat(2001))).toBeNull();
  });
});

describe("sanitizeFactText の記法", () => {
  it.each([
    ["詳しくは[公式の資料](https://example.com/a_(b))を参照する。", "詳しくは公式の資料を参照する。"],
    ["図の通り![図](https://evil.example/x.png)効率が高い。", "図の通り効率が高い。"],
    ["効率は<img src=x onerror=alert(1)>とても高い値である。", "効率はとても高い値である。"],
    ["<<b>script>これは本文の文章である。", "これは本文の文章である。"],
    ["```mermaid これは本文の文章である。", "mermaid これは本文の文章である。"],
    ["~~~ | $$ これは本文の文章である。", "これは本文の文章である。"],
    ["## - これは本文の文章である。", "これは本文の文章である。"],
    ["<sup onmouseover=alert(1)>x</sup> の後ろの本文である。", "x</sup> の後ろの本文である。"],
    ["本文の文章である<!-- 隠し -->。", "本文の文章である。"],
    ["本文の文章である<img/src=x onerror=alert(1)", "本文の文章である"],
    ["本文の文章である<script >alert(1)</script>。", "本文の文章であるalert(1)。"],
    ["文の途中の```も落とす文章である。", "文の途中のも落とす文章である。"],
    ["濃度は 10<sup>5</sup> を超え、H<sub>2</sub>O である。", "濃度は 10<sup>5</sup> を超え、H<sub>2</sub>O である。"],
    ["温度が 5 < x かつ y > 3 の範囲である。", "温度が 5 < x かつ y > 3 の範囲である。"],
    ["配布元は https://example.com/x である。", "配布元は https://example.com/x である。"],
  ])("%s", (raw, expected) => {
    expect(sanitizeFactText(raw)).toBe(expected);
  });
});

describe("科学の文は変えない", () => {
  it.each([
    "T<Tc では超伝導を示し、T>Tc では常伝導になる。",
    "E<Eg では吸収されず、E>Eg で吸収される。",
    "[Ru(bpy)3](PF6)2 は発光する。",
    "[Cu(NH3)4](OH)2 を加える。",
    "期待値 <x> と <r2> を求める。",
    "a<b かつ c>d のとき",
    "the case a<b and c>d holds",
    "p<a のとき x=1 となる。",
    "-40℃ まで動作する。",
    "- 40℃ まで動作する。",
    "> 90% の収率が得られた。",
    "−5 V を印加した。",
    "+3 価の鉄は安定である。",
    "#3 の試料を用いた。",
  ])("%s", (text) => {
    expect(sanitizeFactText(text)).toBe(text);
  });
});

describe("崩れた行", () => {
  it.each([
    ["区切りのあとに空白", "1|" + " ".repeat(4000) + "x"],
    ["番号のあとに空白", "1" + " ".repeat(32000) + "x"],
    ["かっこの開きが続く", "1|1|" + "[".repeat(3990)],
    ["タグの開きが続く", "1|1|" + "<a".repeat(1990)],
    ["リンクの開きが続く", "1|1|" + "[](".repeat(1300)],
    ["属性の無いタグが続く", "1|1|" + "<a x ".repeat(790)],
    ["区切りが続くタグ", "1|1|<a" + " /".repeat(1990)],
  ])("%s でも 50ms 以内に終わる", (_name, line) => {
    const start = performance.now();
    parseWindowExtractorOutput(line, 2, sentences);
    expect(performance.now() - start).toBeLessThan(50);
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
