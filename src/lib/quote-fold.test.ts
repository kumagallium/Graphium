import { describe, expect, it } from "vitest";
import { foldQuoteText } from "./quote-fold";

const same = (a: string, b: string) => foldQuoteText(a) === foldQuoteText(b);

describe("foldQuoteText", () => {
  it.each([
    ["和文の途中の空白", "焼結温度を上 げると粒成 長が進んだ", "焼結温度を上げると粒成長が進んだ"],
    ["行末で分かれた語", "the trans- former model", "the transformer model"],
    ["語の途中のハイフン", "the trans‐former model", "the transformer model"],
    ["ダッシュの字形", "from 300–500 K", "from 300-500 K"],
    ["句読点の字形", "上げると、進んだ。", "上げると,進んだ."],
  ])("%s の違いを吸収する", (_n, a, b) => expect(same(a, b)).toBe(true));

  it.each([
    ["単位の大文字小文字", "strength was 10 MPa", "strength was 10 mPa"],
    ["元素と化合物", "adsorbs CO strongly", "adsorbs Co strongly"],
    ["角括弧の数字", "along the [110] direction", "along the [001] direction"],
    ["数字の間の空白", "Sample B 12 34 56", "Sample B 1234 56"],
    ["語の切れ目", "this effect is not able", "this effect is notable"],
    ["引き算", "the difference a - b", "the difference ab"],
    ["マイナス", "the term x−a", "the term xa"],
    ["1 文字の引き算", "the term x-a", "the term xa"],
    ["符号", "a shift of -5 K", "a shift of 5 K"],
  ])("%s の違いは吸収しない", (_n, a, b) => expect(same(a, b)).toBe(false));
});
