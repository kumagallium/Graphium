// @vitest-environment jsdom
// かぎ括弧や句読点に接した太字が、チャットの表示で太字になることのテスト。

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { markCjkBold, remarkStripCjkBoldMarks } from "./cjk-bold";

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
