import { describe, expect, it } from "vitest";

import { parseClosedHeadingLine, parseHeadingLine } from "./markdown-heading-line";

/** 置き換える前の正規表現。拾うものが変わっていないことの突き合わせに使う */
function byRegExp(line: string, maxLevel: number) {
  const m = new RegExp(`^(#{1,${maxLevel}})\\s+(.+?)\\s*$`).exec(line);
  return m ? { level: m[1].length, text: m[2] } : null;
}

describe("parseHeadingLine", () => {
  it("段と、前後の空白を除いた題を返す", () => {
    expect(parseHeadingLine("## 題  その 2  ")).toEqual({ level: 2, text: "題  その 2" });
    expect(parseHeadingLine("#題")).toBeNull();
    expect(parseHeadingLine("#")).toBeNull();
    expect(parseHeadingLine("#### 題")).toBeNull();
    expect(parseHeadingLine("## 題", 1)).toBeNull();
  });

  it("元の正規表現と同じものを拾う（短い行の総当たり）", () => {
    const chars = ["#", " ", "\t", "\u3000", "a", "\r"];
    let lines = [""];
    for (let len = 0; len < 6; len++) {
      for (const line of lines) {
        for (const max of [1, 3]) {
          expect(parseHeadingLine(line, max), JSON.stringify(line)).toEqual(byRegExp(line, max));
        }
      }
      lines = lines.flatMap((line) => chars.map((c) => line + c));
    }
  });

  it("題の中に長い空白があっても止まらない", () => {
    const gap = " ".repeat(200_000);
    const start = performance.now();
    expect(parseHeadingLine(`# a${gap}b`)?.text).toHaveLength(200_002);
    // 直す前は 1 分ほど掛かる長さ。遅い端末でも余る上限にする
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("parseClosedHeadingLine", () => {
  it("元の正規表現と同じものを拾う（短い行の総当たり）", () => {
    const bad: string[] = [];
    let lines = ["", "#", "   ##", "    #", "#######"];
    for (let len = 0; len < 6; len++) {
      for (const line of lines) {
        const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
        const expected = m ? { level: m[1].length, text: m[2] } : null;
        // 題が空白だけの行は、どの空白を返すかだけが違いうる（使う側はどれも trim する）
        const got = parseClosedHeadingLine(line);
        const same = JSON.stringify(got) === JSON.stringify(expected) ||
          (got && expected && got.level === expected.level && !got.text.trim() && !expected.text.trim());
        if (!same) bad.push(JSON.stringify(line));
      }
      lines = lines.flatMap((line) => ["#", " ", "\t", "a", "\r"].map((c) => line + c));
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("題の中に長い空白があっても止まらない", () => {
    const start = performance.now();
    expect(parseClosedHeadingLine(`## a${" ".repeat(200_000)}b ##`)?.text).toHaveLength(200_002);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
