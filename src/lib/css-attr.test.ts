// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cssAttrValue, safeCssColor } from "./css-attr";

describe("cssAttrValue", () => {
  it("ふつうの id は、そのまま埋め込んだときと同じ文字列になる", () => {
    for (const id of ["0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b", "initialBlockId", "abc_DEF-123", "main", "日本語の id", "a b", "x{}y", "a]b[c", "a,b>c"]) {
      expect(cssAttrValue(id)).toBe(`"${id}"`);
    }
  });

  it("引用符・逆斜線・改行などは、文字列の外へ出ない形にする", () => {
    expect(cssAttrValue('x"],html,*,[q="')).toBe('"x\\"],html,*,[q=\\""');
    expect(cssAttrValue("a\\b")).toBe('"a\\\\b"');
    expect(cssAttrValue("a\nb\rc\fd\te")).toBe('"a\\a b\\d c\\c d\\9 e"');
    expect(cssAttrValue("a\u0000b\u007fc")).toBe('"a\uFFFDb\\7f c"');
  });

  it("文字列でない値は、数と真偽だけ文字にする（それ以外は空）", () => {
    expect(cssAttrValue(12)).toBe('"12"');
    expect(cssAttrValue(true)).toBe('"true"');
    for (const v of [null, undefined, {}, [], { toString: 1 }, () => "x", Symbol("s")]) expect(cssAttrValue(v)).toBe('""');
  });

  it("どんな id でも、探す文は例外にならず、その id の要素だけを指す", () => {
    const ids = [
      'x"],html,*,[q="',
      'x"]{} html{background-image:url(https://attacker.example/leak)} [a="',
      "x\n{} body{display:none} .q{",
      "a\\",
      '"',
      "\\\"",
      "a\u0000b",
      "'x'",
      "</style><script>alert(1)</script>",
      "ふつう",
    ];
    const root = document.createElement("div");
    document.body.appendChild(root);
    for (const id of ids) {
      const el = document.createElement("div");
      el.setAttribute("data-id", id);
      el.setAttribute("data-node-type", "blockOuter");
      root.appendChild(el);
    }
    for (const id of ids) {
      const selector = `[data-id=${cssAttrValue(id)}][data-node-type="blockOuter"]`;
      const found = [...document.querySelectorAll(selector)];
      // NUL は置き換え文字になるので、その id の要素には当たらない（例外にならなければよい）
      if (id.includes("\u0000")) expect(found).toHaveLength(0);
      else expect(found.map((el) => el.getAttribute("data-id")), JSON.stringify(id)).toEqual([id]);
    }
    root.remove();
  });

  it("長い id でも時間がかからない", () => {
    const id = '"\\\n'.repeat(200_000);
    const started = performance.now();
    expect(cssAttrValue(id).length).toBeGreaterThan(id.length);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("safeCssColor", () => {
  it("色の書き方だけを通す", () => {
    for (const c of ["#DC2626", "#fff", "#12345678", "rgb(220, 38, 38)", "rgba(0,0,0,0.5)", "hsl(210 50% 40% / 0.5)", "hsla(210deg, 50%, 40%, 1)", "red", " rebeccapurple "]) {
      expect(safeCssColor(c), c).toBe(c.trim());
    }
  });

  it("外の画像を読む値・宣言を足す値・文字列でない値は通さない", () => {
    for (const c of [
      "url(https://attacker.example/x.png)",
      "red;background:url(https://attacker.example/x)",
      "var(--x)",
      "image-set('https://attacker.example/x' 1x)",
      "#12",
      "",
      "a",
      "rgb(0,0,0);x:y",
      'red"><img src=x onerror=alert(1)>',
      "expression(alert(1))",
      12,
      null,
      undefined,
      { toString: 1 },
      ["red"],
    ]) {
      expect(safeCssColor(c), String(JSON.stringify(c))).toBeNull();
    }
  });

  it("長い空白の値でも時間がかからない", () => {
    const started = performance.now();
    expect(safeCssColor(`rgb(${" ".repeat(200_000)}x`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
