import { DOMParser, parseHTML } from "linkedom";
import { afterEach, describe, expect, it } from "vitest";
import { escapeAmpersandsInAttributes } from "./linkedom-attr-escape";

/** 値を属性に入れ、書き出して読み直した後の値 */
function roundTrip(value: string): { html: string; back: string | null } {
  const { document } = parseHTML("<!doctype html><html><body><div></div></body></html>");
  document.querySelector("div")!.setAttribute("data-x", value);
  const html = document.body.innerHTML;
  document.body.innerHTML = html;
  return { html, back: document.querySelector("div")!.getAttribute("data-x") };
}

describe("linkedom の属性の書き出し", () => {
  afterEach(() => escapeAmpersandsInAttributes(true));

  const tricky = [
    "a&b",
    "&amp;",
    "&#x4e00;",
    "&#32;",
    "?a=1&copy=2&reg;x",
    "&amp;amp;#38;",
    'say "hi" & <bye>',
    "'single' and \"double\"",
    "line\nbreak\ttab",
    "",
  ];

  it("書き出して読み直しても、値が変わらない", () => {
    for (const value of tricky) expect(roundTrip(value).back, JSON.stringify(value)).toBe(value);
  });

  it("でたらめな値でも変わらない", () => {
    // 種は固定（同じ並びを毎回試す）
    let seed = 20261224;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const alphabet = ["&", "#", "x", ";", "a", "m", "p", "l", "t", "g", "q", "u", "o", '"', "'", "<", ">", "=", " ", "3", "8", "4", "e", "0", "\n", "/", "一"];
    for (let i = 0; i < 5000; i++) {
      let value = "";
      for (let j = 1 + next(14); j > 0; j--) value += alphabet[next(alphabet.length)];
      expect(roundTrip(value).back, JSON.stringify(value)).toBe(value);
    }
  });

  it("& を実体参照にして出す。& の無い値の書き出しは変えない", () => {
    expect(roundTrip("?a=1&b=2").html).toBe('<div data-x="?a=1&amp;b=2"></div>');
    expect(roundTrip('"q"').html).toBe('<div data-x="&quot;q&quot;"></div>');
    const { document } = parseHTML('<!doctype html><html><body><input disabled class="a b" id="x" hidden value=""></body></html>');
    expect(document.body.innerHTML).toBe('<input disabled class="a b" id="x" hidden value="">');
  });

  it("外すと linkedom の元の書き出しに戻る（この部品が何を直しているかの確かめ）", () => {
    escapeAmpersandsInAttributes(false);
    // 置き換えを外すと出力が変わることの確かめ。変わらなくなったら、この部品は要らなくなる
    expect(roundTrip("&#x4e00;")).toEqual({ html: '<div data-x="&#x4e00;"></div>', back: "一" });
    escapeAmpersandsInAttributes(true);
    expect(roundTrip("&#x4e00;")).toEqual({ html: '<div data-x="&amp;#x4e00;"></div>', back: "&#x4e00;" });
  });

  it("XML 文書の書き出しは二重に変えない", () => {
    // XML 文書では、linkedom が自分で & を実体参照にして出す
    const xml = new DOMParser().parseFromString('<r a="x &amp; y"/>', "text/xml");
    expect(xml.toString()).toContain('a="x &amp; y"');
    expect(xml.toString()).not.toContain("&amp;amp;");
  });
});
