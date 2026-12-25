// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { interceptSvgAnchorClick } from "./svg-anchor-click";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function click(id: string) {
  const ev = { target: document.getElementById(id), defaultPrevented: false, preventDefault: vi.fn() };
  interceptSvgAnchorClick(ev);
  return ev;
}

describe("Reader 本文の SVG <a>", () => {
  it("xlink:href の https は既定の遷移を止めて新しいタブで開く", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    document.body.innerHTML = `<svg><a xlink:href="https://attacker.example/signin"><rect id="r" width="9" height="9"/></a></svg>`;
    const ev = click("r");
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("javascript: は遷移も実行もしない", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    document.body.innerHTML = `<svg><a href="java&#9;script:alert(1)"><rect id="r" width="9" height="9"/></a></svg>`;
    const ev = click("r");
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("HTML の <a> も既定の遷移を止めて、新しいタブで開く", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    document.body.innerHTML = `<p><a href="https://example.com/"><span id="s">x</span></a></p>`;
    expect(click("s").preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
  });

  it("リンクの外のクリックには触らない", () => {
    document.body.innerHTML = `<p><span id="s">x</span></p>`;
    expect(click("s").preventDefault).not.toHaveBeenCalled();
  });

  it("use が複製した中身のクリックは、行き先が見えなくても既定の動作を止める", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    document.body.innerHTML = `<svg><use id="u" href="#x"/></svg>`;
    expect(click("u").preventDefault).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("リンクの中の use は、外側のリンクを開く", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    document.body.innerHTML = `<svg><a href="https://example.com/"><use id="u" href="#x"/></a></svg>`;
    expect(click("u").preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer");
  });
});

describe("Reader 本文の重なったリンク", () => {
  /** パーサでは作れない入れ子も、DOM として組んで確かめる。 */
  function nest(outer: Element, inner: Element): Element {
    const leaf = document.createElement("span");
    inner.appendChild(leaf);
    outer.appendChild(inner);
    document.body.appendChild(outer);
    return leaf;
  }
  const svgA = (href?: string) => {
    const a = document.createElementNS("http://www.w3.org/2000/svg", "a");
    if (href) a.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", href);
    return a;
  };
  const htmlA = (href?: string) => {
    const a = document.createElement("a");
    if (href !== undefined) a.setAttribute("href", href);
    return a;
  };
  const fire = (target: Element) => {
    const ev = { target, defaultPrevented: false, preventDefault: vi.fn() };
    interceptSvgAnchorClick(ev);
    return ev;
  };

  it("行き先の無い a で止まらず、行き先のある外側のリンクを扱う", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const ev = fire(nest(svgA("https://example.org/outer"), htmlA()));
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("https://example.org/outer", "_blank", "noopener,noreferrer");
  });

  it("HTML のリンクが別のリンクの中にあるときは、近いほうを外で開く", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const ev = fire(nest(svgA("https://example.org/outer"), htmlA("https://example.org/inner")));
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("https://example.org/inner", "_blank", "noopener,noreferrer");
  });

  it("行き先がどこにも無ければ何もしない", () => {
    expect(fire(nest(svgA(), htmlA())).preventDefault).not.toHaveBeenCalled();
  });
});
