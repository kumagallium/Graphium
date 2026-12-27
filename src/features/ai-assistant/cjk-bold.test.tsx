// @vitest-environment jsdom
// かぎ括弧や句読点に接した太字が、チャットの表示で太字になることのテスト。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { inlineCodeRanges, markCjkBold, remarkStripCjkBoldMarks } from "./cjk-bold";

afterEach(cleanup);

const show = (markdown: string) =>
  render(
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkStripCjkBoldMarks]}>{markCjkBold(markdown)}</ReactMarkdown>,
  ).container;
const bold = (el: HTMLElement) => [...el.querySelectorAll("strong")].map((s) => s.textContent);

describe("markCjkBold", () => {
  it("閉じの ** がかぎ括弧の直後で、次が文字でも太字になる", () => {
    const el = show("**主な理由は「玉ねぎの水分量の違い」**です。");
    expect(bold(el)).toEqual(["主な理由は「玉ねぎの水分量の違い」"]);
    expect(el.textContent).toBe("主な理由は「玉ねぎの水分量の違い」です。");
  });

  it("開きの ** が文字の直後で、次がかぎ括弧でも太字になる", () => {
    const el = show("これは**「結果」**と**（条件）**です");
    expect(bold(el)).toEqual(["「結果」", "（条件）"]);
    expect(el.textContent).toBe("これは「結果」と（条件）です");
  });

  it("句点で終わる太字も太字になる", () => {
    expect(bold(show("**弱火で炒めます。**次に水を足します。"))).toEqual(["弱火で炒めます。"]);
  });

  it("コードブロックとインラインコードの中は変えない", () => {
    const source = "`は**「x」**で`\n\n```\nは**「y」**で\n```";
    expect(markCjkBold(source)).toBe(source);
  });

  it("閉じていないコードブロックの中も変えない", () => {
    const source = "```\nは**「y」**で";
    expect(markCjkBold(source)).toBe(source);
  });

  it("書いている途中の未完の ** はそのまま出る", () => {
    const el = show("結論は**「水分");
    expect(bold(el)).toEqual([]);
    expect(el.textContent).toBe("結論は**「水分");
  });

  it("もともと太字になる書き方と英文は変えない", () => {
    for (const source of ["これは**太字**です", "call f(**kwargs, **opts) now", "2**10 と 3**4", "a**(b)**c"]) {
      expect(markCjkBold(source)).toBe(source);
    }
  });
});

describe("インラインコードの範囲", () => {
  // 比べる相手: 正規表現 1 本で探す、素朴な書き方
  const plain = (line: string) => [...line.matchAll(/(`+)[\s\S]*?[^`]\1(?!`)/g)].map((m) => [m.index, m.index + m[0].length]);

  it("元の正規表現と同じ範囲になる", () => {
    const bad: string[] = [];
    const check = (line: string) => {
      if (JSON.stringify(inlineCodeRanges(line)) !== JSON.stringify(plain(line))) bad.push(line);
    };
    // 3 種類の字・長さ 9 までの総当たり
    let words = [""];
    for (let len = 0; len <= 9; len++) {
      words.forEach(check);
      words = words.flatMap((w) => ["`", "a", "*"].map((c) => w + c));
    }
    // 種を決めた乱数で、長さの違う並びを混ぜた行
    let seed = 11;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const parts = ["`", "``", "```", "`````", "a", " ", "**", "\\", "「", "\n"];
    for (let i = 0; i < 30_000; i++) check(Array.from({ length: next(24) }, () => parts[next(parts.length)]).join(""));
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("閉じの無い長いバッククォートの並びで止まらない", () => {
    const started = performance.now();
    const line = `**a** x ${"`".repeat(200_000)}`;
    expect(markCjkBold(line)).toBe(line);
    // 長さの違う並びが続く形（対が見つからない）と、太字と短いコードが交互に続く形
    const stairs = Array.from({ length: 600 }, (_, i) => "`".repeat(600 - i)).reverse().join(" ");
    expect(markCjkBold(`**a** ${stairs}`)).toBe(`**a** ${stairs}`);
    const many = "**「あ」**い`c`".repeat(20_000);
    expect(markCjkBold(many).length).toBe(many.length + 20_000);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
