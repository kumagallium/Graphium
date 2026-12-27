import { describe, expect, it } from "vitest";
import { renderNumberedSection, splitSourceSentences } from "./source-sentences";
import { passageAppearsIn } from "./source-citations";

describe("splitSourceSentences", () => {
  it("日本語は句点で分ける", () => {
    const items = splitSourceSentences(
      "結晶シリコン太陽電池は最も普及している太陽電池である。実験室での最高変換効率は 26.7% に達している。",
    );
    expect(items.map((i) => i.text)).toEqual([
      "結晶シリコン太陽電池は最も普及している太陽電池である。",
      "実験室での最高変換効率は 26.7% に達している。",
    ]);
  });

  it("英語は大文字・数字の前の空白で分け、小数点では分けない", () => {
    const items = splitSourceSentences(
      "The cell reached an efficiency of 26.7 percent. It was reported by a research group in 2017.",
    );
    expect(items.map((i) => i.text)).toEqual([
      "The cell reached an efficiency of 26.7 percent.",
      "It was reported by a research group in 2017.",
    ]);
  });

  it("百科事典型と Markdown の見出しは heading にする", () => {
    const items = splitSourceSentences("== 概要 ==\n## Background\n本文の一文目はここに十分な長さで書いてある。");
    expect(items).toEqual([
      { text: "概要", heading: true },
      { text: "Background", heading: true },
      { text: "本文の一文目はここに十分な長さで書いてある。", heading: false },
    ]);
  });

  it("20 字未満の切れ端は前の文につなぐ（見出しの直後は単独の文）", () => {
    const items = splitSourceSentences("見出しの直後は短い。\n== 次 ==\n短い。\n前の文は二十字以上の長さになるように書いてある。\n補足。");
    expect(items.map((i) => i.text)).toEqual([
      "見出しの直後は短い。",
      "次",
      "短い。",
      "前の文は二十字以上の長さになるように書いてある。 補足。",
    ]);
  });
});

describe("切れ端をつないだ文の照合", () => {
  it.each([
    "前の文は二十字以上の長さになるように書いてある。\n補足の文。",
    "前の文は二十字以上の長さになるように書いてある。補足の文。",
    "The first sentence is long enough to stand alone. See Fig.\n2 now.",
  ])("空白でつないだ文は資料の文字に一致する: %s", (text) => {
    const [first] = splitSourceSentences(text);
    expect(passageAppearsIn(first.text, text)).toBe(true);
  });
});

describe("病的な入力", () => {
  it.each([
    ["= が 4,000 個と x", "=".repeat(4000) + "x"],
    ["= が 20,000 個", "=".repeat(20000)],
    ["空白が 20,000 個", "a" + " ".repeat(20000) + "b"],
    ["= のあとに空白", "=" + " ".repeat(20000) + "x"],
    ["# のあとに空白", "#" + " ".repeat(20000) + "x"],
    ["句点のあとに空白", "a." + " ".repeat(20000) + "b"],
  ])("%s は 50ms 以内に終わる", (_name, text) => {
    const start = performance.now();
    splitSourceSentences(text);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe("renderNumberedSection", () => {
  it("見出しには番号を振らない", () => {
    const { shown, sentences } = renderNumberedSection([
      { text: "概要", heading: true },
      { text: "一つ目の文。", heading: false },
      { text: "二つ目の文。", heading: false },
    ]);
    expect(shown).toBe("## 概要\n1: 一つ目の文。\n2: 二つ目の文。");
    expect(sentences).toEqual(["一つ目の文。", "二つ目の文。"]);
  });
});
