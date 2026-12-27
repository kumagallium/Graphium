// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { isHeadingBlock, isTableBlock } from "./label-visibility";

afterEach(() => {
  document.body.innerHTML = "";
});

function mount(id: string, inner: string): void {
  const el = document.createElement("div");
  el.setAttribute("data-id", id);
  el.innerHTML = inner;
  document.body.appendChild(el);
}

describe("isHeadingBlock / isTableBlock", () => {
  it("ブロックの中身で見出し・表を見分ける", () => {
    mount("h", "<h2>見出し</h2>");
    mount("t", "<table><tbody><tr><td>a</td></tr></tbody></table>");
    mount("p", "<p>段落</p>");
    expect([isHeadingBlock("h"), isHeadingBlock("t"), isHeadingBlock("p"), isHeadingBlock("無い")]).toEqual([true, false, false, false]);
    expect([isTableBlock("h"), isTableBlock("t"), isTableBlock("p"), isTableBlock("無い")]).toEqual([false, true, false, false]);
  });

  it("id に引用符・波括弧・改行があっても例外にならず、その id のブロックだけを見る", () => {
    const hostile = ['x"],html,*,[q="', 'x"]{} html{color:red} [a="', "x\n{} body{display:none} .q{", "a\\", '"'];
    mount("other", "<h1>別の見出し</h1><table></table>");
    for (const id of hostile) {
      expect(isHeadingBlock(id), JSON.stringify(id)).toBe(false);
      expect(isTableBlock(id), JSON.stringify(id)).toBe(false);
    }
    mount(hostile[0], "<h3>この id の見出し</h3>");
    mount(hostile[2], "<table></table>");
    expect(isHeadingBlock(hostile[0])).toBe(true);
    expect(isTableBlock(hostile[0])).toBe(false);
    expect(isTableBlock(hostile[2])).toBe(true);
  });
});
