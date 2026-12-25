// @vitest-environment jsdom
// 外から来た HTML の data-* を外しつつ、数式と図の印を組み立て直す（エディタ込みの確認は
// src/base/editor.foreign-math.test.tsx）

import { describe, expect, it, vi } from "vitest";
import {
  FOREIGN_LATEX_MAX,
  foreignHtmlSupportOf,
  removeForeignDataAttributes,
  sanitizeForeignHtml,
} from "./foreign-html";

const ALL = { math: true, inlineMath: true, diagram: true };
const NONE = { math: false, inlineMath: false, diagram: false };
const MATH =
  '<span class="katex-display"><span class="katex"><math display="block"><semantics><mi>x</mi>' +
  '<annotation encoding="application/x-tex">x</annotation></semantics></math></span></span>';
const DIAGRAM = '<pre><code class="language-mermaid">flowchart TD<br>A--&gt;B\n</code></pre>';

describe("sanitizeForeignHtml", () => {
  it("相手の data-* は外れ、印はこちらで作った形だけになる", () => {
    expect(sanitizeForeignHtml(`<div data-content-type="calc" data-source="a">${MATH}</div>`, ALL)).toBe(
      '<div><div data-content-type="math" data-latex="x"></div></div>',
    );
  });

  it("図は文を持つ印になる（改行のタグも改行になる）", () => {
    expect(sanitizeForeignHtml(DIAGRAM, ALL)).toBe(
      '<div data-content-type="diagram" data-source="flowchart TD\nA-->B"></div>',
    );
  });

  it("貼る先に型が無ければ、中身を残す（印は作らない）", () => {
    const out = sanitizeForeignHtml(MATH + DIAGRAM, NONE);
    expect(out).not.toContain("data-");
    expect(out).toContain("flowchart TD");
    expect(out).toContain("<annotation");
  });

  it("ブロックを置けない場所の図と、コードの中の数式は、そのまま", () => {
    const out = sanitizeForeignHtml(`<ul><li>${DIAGRAM}</li></ul><pre><code>${MATH}</code></pre>`, ALL);
    expect(out).not.toContain("data-content-type");
    expect(out).not.toContain("data-inline-content-type");
  });

  it("表のセルが行き先なら、数式は文中の形にし、図はコードのままにする", () => {
    const editor = { schema: { blockSchema: { math: {}, diagram: {} }, inlineContentSchema: { inlineMath: {} } } };
    const out = sanitizeForeignHtml(MATH + DIAGRAM, foreignHtmlSupportOf(editor, true));
    expect(out).toContain('<span data-inline-content-type="inlineMath" data-latex="x"></span>');
    expect(out).not.toContain("data-content-type");
    expect(out).toContain('class="language-mermaid"');
  });

  it("数式のほかに中身がある katex の要素は、丸ごとは置き換えない", () => {
    const math = (latex: string) =>
      `<math><semantics><mi>${latex}</mi><annotation encoding="application/x-tex">${latex}</annotation></semantics></math>`;
    for (const cls of ["katex", "katex-display"]) {
      const out = sanitizeForeignHtml(`<div class="${cls}"><p>前の段落</p>${math("x")}<p>後の段落</p></div>`, ALL);
      expect(out).toContain("前の段落");
      expect(out).toContain("後の段落");
      expect(out).toContain('data-latex="x"');
    }
    const two = sanitizeForeignHtml(`<div class="katex">${math("x")}${math("y")}</div>`, ALL);
    expect(two).toContain('data-latex="x"');
    expect(two).toContain('data-latex="y"');
  });

  it("code の外に文字がある pre は、そのまま", () => {
    const out = sanitizeForeignHtml('<pre>前置き<code class="language-mermaid">A</code></pre>', ALL);
    expect(out).toContain("前置き");
    expect(out).not.toContain("data-content-type");
  });
});

// ブラウザのコピーは表示されない annotation を落とすので、描画結果を包む要素の data-latex を読む
describe("annotation の無い KaTeX の描画結果", () => {
  const mathml = (display: boolean) => `<math${display ? ' display="block"' : ""}><semantics><mi>x</mi></semantics></math>`;
  const rendered = (display: boolean) => {
    const inner =
      `<span class="katex"><span class="katex-mathml">${mathml(display)}</span>` +
      '<span class="katex-html"><span class="mord">x</span></span></span>';
    return display ? `<span class="katex-display">${inner}</span>` : inner;
  };
  const block = (latex: string, body = rendered(true)) =>
    `<div data-content-type="math" data-latex="${latex}"><div><span>${body}</span></div></div>`;
  const inline = (latex: string, body = rendered(false)) =>
    `<span data-inline-content-type="inlineMath" data-latex="${latex}"><span>${body}</span></span>`;
  const marks = (html: string) => {
    const doc = new DOMParser().parseFromString(sanitizeForeignHtml(html, ALL), "text/html");
    const of = (selector: string) => Array.from(doc.querySelectorAll(selector), (e) => e.getAttribute("data-latex"));
    return {
      block: of('[data-content-type="math"]'),
      inline: of('[data-inline-content-type="inlineMath"]'),
      doc,
    };
  };

  it("数式ブロックと文中の数式の要素の data-latex から戻る", () => {
    const out = marks(`${block("E=mc^2")}<p>a ${inline("x^2")} b</p>`);
    expect(out.block).toEqual(["E=mc^2"]);
    expect(out.inline).toEqual(["x^2"]);
    expect(out.doc.querySelector(".katex-html, math")).toBeNull();
  });

  it("KaTeX の要素に付いた data-latex も読む", () => {
    expect(marks(`<p><span data-latex="y" class="katex">${mathml(false)}</span></p>`).inline).toEqual(["y"]);
  });

  // 数式の上から選び始めたコピーは、前にある MathML の側を含まない
  it("見た目の側（katex-html）だけが残った形も戻る", () => {
    const html = (display: boolean) => {
      const inner = '<span class="katex"><span class="katex-html"><span class="mord">x</span></span></span>';
      return display ? `<span class="katex-display">${inner}</span>` : inner;
    };
    const out = marks(`${block("E=mc^2", html(true))}<p>${inline("x^2", html(false))} b</p>`);
    expect(out.block).toEqual(["E=mc^2"]);
    expect(out.inline).toEqual(["x^2"]);
    expect(out.doc.querySelector(".katex-html")).toBeNull();
    expect(out.doc.body.textContent).toBe(" b");
  });

  it("コピーの末尾に足された改行が MathML の外へ出る形でも戻る", () => {
    const cut = '<math><semantics><mrow><msup><br class="Apple-interchange-newline">';
    const out = marks(`<p>a ${inline("x^2", `<span class="katex"><span class="katex-mathml">${cut}</span></span>`)}`);
    expect(out.inline).toEqual(["x^2"]);
  });

  it("annotation があれば、data-latex は使わない", () => {
    expect(marks(block("偽", MATH)).block).toEqual(["x"]);
  });

  it("値は数式の文字になるだけで、ほかの型の印は生まれない", () => {
    const evil = '</span><div data-content-type="calc" data-source="a=1"></div>';
    const out = marks(block(evil.replace(/"/g, "&quot;")));
    expect(out.block).toEqual([evil]);
    expect(out.doc.querySelector('[data-content-type="calc"]')).toBeNull();
  });

  it("KaTeX の描画結果でない要素の data-latex は読まない", () => {
    for (const html of [
      '<div data-latex="x">本文</div>',
      '<div data-content-type="math" data-latex="x">本文</div>',
      `<p><math data-latex="x"><semantics><mi>y</mi></semantics></math></p>`,
      `<div data-latex="x">${rendered(false)}</div>`,
      '<p><span data-latex="x" class="katex">本文</span></p>',
      '<p><span data-latex="x" class="katex"><span class="katex-html">x</span>本文</span></p>',
    ]) {
      const out = marks(html);
      expect([...out.block, ...out.inline], html).toEqual([]);
    }
  });

  it("数式を 2 つ包む要素の値と、長すぎる値は使わない", () => {
    const htmlOnly = '<span class="katex"><span class="katex-html">x</span></span>';
    for (const html of [
      block("x", rendered(false) + rendered(false)),
      block("x", htmlOnly + htmlOnly),
      block("x".repeat(FOREIGN_LATEX_MAX + 1)),
    ]) {
      const out = marks(html);
      expect([...out.block, ...out.inline]).toEqual([]);
    }
  });
});

describe("数式の要素の入れ子", () => {
  const tex = '<annotation encoding="application/x-tex">x</annotation>';
  const nested = (open: string, close: string, core: string) =>
    open.repeat(300) + core + "<span></span>".repeat(3000) + "t" + close.repeat(300);

  it("要素を複製せず、入れ子の深さに時間が掛け算にならない", () => {
    const html = nested('<span class="katex">', "</span>", `<math>${tex}</math>`);
    const clone = vi.spyOn(Node.prototype, "cloneNode");
    const started = performance.now();
    const out = sanitizeForeignHtml(html, ALL);
    // 要素ごとに中身を調べ直す形なら、この入力は何十秒も掛かる
    expect(performance.now() - started).toBeLessThan(5000);
    expect(clone).not.toHaveBeenCalled();
    clone.mockRestore();
    expect(out).toContain('data-latex="x"');
  });

  it("数式でないものを包む katex の要素の内側の数式は、丸ごと戻る", () => {
    const real = `<span class="katex"><span class="katex-mathml"><math>${tex}</math></span><span class="katex-html">見た目</span></span>`;
    const out = sanitizeForeignHtml(`<div class="katex"><p>前の段落</p>${real}<p>後の段落</p></div>`, ALL);
    expect(out).toContain("前の段落");
    expect(out).toContain("後の段落");
    expect(out).toContain('data-latex="x"');
    expect(out).not.toContain("見た目");
  });
});

describe("removeForeignDataAttributes（エディタが解析する木）", () => {
  const strippedTree = (html: string): HTMLElement => {
    const root = document.createElement("div");
    root.innerHTML = html;
    removeForeignDataAttributes(root);
    return root;
  };
  const stripped = (html: string): string => strippedTree(html).innerHTML;

  it("相手の data-* はすべて外し、ほかの属性と中身は残す", () => {
    expect(
      stripped(
        '<div data-content-type="mcpApp" data-server="x" class="c"><p data-text-alignment="right" title="t">文</p></div>',
      ),
    ).toBe('<div class="c"><p title="t">文</p></div>');
  });

  it("切り出しの文脈の印も外す", () => {
    expect(stripped('<p data-pm-slice="0 0 []">文</p>')).toBe("<p>文</p>");
  });

  it("こちらで組み立てる形の数式・図の印は残す", () => {
    const markers =
      '<div data-content-type="math" data-latex="x"></div>' +
      '<span data-inline-content-type="inlineMath" data-latex="y"></span>' +
      '<div data-content-type="diagram" data-source="graph TD"></div>';
    expect(stripped(markers)).toBe(markers);
  });

  it.each([
    ["属性が 1 つ多い", '<div data-content-type="math" data-latex="x" data-extra="1"></div>', "<div></div>"],
    ["data-* でない属性が 1 つ多い", '<div data-content-type="math" data-latex="x" class="k"></div>', '<div class="k"></div>'],
    ["中身がある", '<div data-content-type="math" data-latex="x">中身</div>', "<div>中身</div>"],
    ["子の要素がある", '<div data-content-type="math" data-latex="x"><b data-x="1">子</b></div>', "<div><b>子</b></div>"],
    ["型が数式・図でない", '<div data-content-type="calc" data-latex="x"></div>', "<div></div>"],
    ["数式なのに中身の属性が違う", '<div data-content-type="math" data-source="x"></div>', "<div></div>"],
    ["図なのに中身の属性が違う", '<div data-content-type="diagram" data-latex="x"></div>', "<div></div>"],
    ["中身の属性が無い", '<div data-content-type="math" class="k"></div>', '<div class="k"></div>'],
    ["ブロックの印が span に付いている", '<span data-content-type="math" data-latex="x"></span>', "<span></span>"],
    ["文中の数式の印が div に付いている", '<div data-inline-content-type="inlineMath" data-latex="x"></div>', "<div></div>"],
    ["行内の型が数式でない", '<span data-inline-content-type="inlineImage" data-latex="x"></span>', "<span></span>"],
  ])("印に似せた形（%s）は外す", (_name, html, expected) => {
    expect(stripped(html)).toBe(expected);
  });

  it("深い入れ子でも、すべての要素から外す", () => {
    const depth = 2000;
    const html = `${'<div data-id="a">'.repeat(depth)}文${"</div>".repeat(depth)}`;
    // 文字列に戻さずに確かめる（試験の環境の直列化は、深い木で止まる）
    const root = strippedTree(html);
    expect(root.querySelectorAll("div").length).toBe(depth);
    expect(root.querySelectorAll("[data-id]").length).toBe(0);
    expect(root.textContent).toBe("文");
  }, 60_000);
});
