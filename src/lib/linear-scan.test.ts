import { describe, expect, it } from "vitest";

import { joinLines, linkReader, replaceDelimited, trimTrailingDotsAndSpaces } from "./linear-scan";

/** chars を並べた、長さ max までのすべての文字列 */
function* everyString(chars: string[], max: number): Generator<string> {
  let lines = [""];
  for (let len = 0; len <= max; len++) {
    yield* lines;
    if (len < max) lines = lines.flatMap((line) => chars.map((c) => line + c));
  }
}

/** 食い違った入力を返す（1 件ずつ expect すると遅いので、まとめて確かめる） */
function mismatches(inputs: Iterable<string>, actual: (s: string) => unknown, expected: (s: string) => unknown): string[] {
  const bad: string[] = [];
  for (const s of inputs) {
    if (JSON.stringify(actual(s)) !== JSON.stringify(expected(s))) bad.push(JSON.stringify(s));
  }
  return bad.slice(0, 5);
}

/** 直す前は数十秒から数分掛かる長さ。遅い端末でも余る上限にする */
function expectFast(run: () => unknown) {
  const start = performance.now();
  run();
  expect(performance.now() - start).toBeLessThan(2000);
}

describe("replaceDelimited", () => {
  const mark = (full: string, inner: string) => (inner.trim() ? `<${inner}>` : full);

  it("元の正規表現と同じものを置き換える（総当たり）", () => {
    const inputs = [...everyString(["\\", "[", "]", "a", " ", "\uFDD0"], 7)];
    expect(
      mismatches(inputs, (s) => replaceDelimited(s, "\\[", "\\]", mark), (s) => s.replace(/\\\[([\s\S]+?)\\\]/g, mark)),
    ).toEqual([]);
    expect(
      mismatches(
        inputs,
        (s) => replaceDelimited(s, "\\[", "\\]", mark, "\uFDD0"),
        (s) => s.replace(/\\\[([^\uFDD0]+?)\\\]/g, mark),
      ),
    ).toEqual([]);
  });

  it("閉じない記号や、またげない文字が続いても止まらない", () => {
    expectFast(() => replaceDelimited("\\[".repeat(200_000), "\\[", "\\]", mark));
    expectFast(() => replaceDelimited(`${"\\[".repeat(200_000)}\uFDD0\\]`, "\\[", "\\]", mark, "\uFDD0"));
  });
});

describe("linkReader", () => {
  const RE = /^\[([^\]\n]+?)\]\(([^)\n]+?)\)/;

  it("どの位置から読んでも、元の正規表現と同じリンクを返す（総当たり）", () => {
    const actual = (s: string) => {
      const read = linkReader(s);
      return [...s].map((_, i) => read(i));
    };
    const expected = (s: string) =>
      [...s].map((_, i) => {
        const m = RE.exec(s.slice(i));
        return m ? { label: m[1], href: m[2], length: m[0].length } : null;
      });
    expect(mismatches(everyString(["[", "]", "(", ")", "a", "\n"], 7), actual, expected)).toEqual([]);
  });

  it("閉じない記号が続いても止まらない", () => {
    for (const unit of ["[", "[a](", "[a](\n"]) {
      const text = unit.repeat(200_000);
      expectFast(() => {
        const read = linkReader(text);
        for (let i = 0; i < text.length; i++) read(i);
      });
    }
  });
});

describe("trimTrailingDotsAndSpaces", () => {
  it("元の正規表現と同じものを落とし、長い連続でも止まらない", () => {
    expect(
      mismatches(everyString([".", " ", "\u3000", "a", "\n"], 6), trimTrailingDotsAndSpaces, (s) => s.replace(/[.\s]+$/, "")),
    ).toEqual([]);
    expectFast(() => trimTrailingDotsAndSpaces(`${".".repeat(500_000)}a`));
    expectFast(() => trimTrailingDotsAndSpaces(`a${".".repeat(500_000)}`));
  });
});

describe("joinLines", () => {
  it("元の正規表現と同じ結果になり、長い空白でも止まらない", () => {
    expect(
      mismatches(everyString([" ", "\n", "\r", "\u3000", "a"], 7), joinLines, (s) => s.replace(/\s*\n\s*/g, " ")),
    ).toEqual([]);
    expectFast(() => joinLines(`a${" ".repeat(500_000)}b\n`));
  });
});
