// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  buildReaderFragment,
  findReaderAnchorTarget,
  READER_ANCHOR_ATTR,
  READER_ID_PREFIX,
  rewriteLocalUrlRefs,
} from "./reader-dom";

const WEB = { imageBase: "/api" } as const;
const PROXIED = "/api/url/image-proxy?url=https%3A%2F%2Fexample.org%2Fa.png";

/** 清めた断片を、画面と同じ文書の要素に入れて返す。 */
function render(html: string, opts: { imageBase: string | null } = WEB): HTMLElement {
  const host = document.createElement("div");
  host.appendChild(buildReaderFragment(html, opts));
  return host;
}

const HTML_NS = "http://www.w3.org/1999/xhtml";

/** 残ってはいけないものを数える（要素・属性・行き先）。空なら合格。 */
function violations(root: Element): string[] {
  const bad: string[] = [];
  const forbiddenTags = new Set([
    "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button",
    "textarea", "select", "option", "meta", "link", "base", "noscript", "noembed", "noframes", "template",
    "video", "audio", "source", "track", "canvas", "map", "area", "title-html", "animate", "set",
    "animatetransform", "animatemotion", "filter", "feimage", "annotation-xml", "maction", "mglyph", "handler",
    "listener", "discard", "portal", "slot",
  ]);
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const tag = el.localName.toLowerCase();
    if (forbiddenTags.has(tag)) bad.push(`<${tag}>`);
    if (tag.includes("-") && tag !== "annotation-xml") bad.push(`custom <${tag}>`);
    if (el.namespaceURI === HTML_NS && tag === "title") bad.push("<title> (html)");
    for (const name of el.getAttributeNames()) {
      const lower = name.toLowerCase();
      const value = el.getAttribute(name) ?? "";
      if (lower.startsWith("on")) bad.push(`${tag}[${name}]`);
      if (["class", "name", "srcset", "sizes", "action", "formaction", "background", "is", "slot", "part"].includes(lower)) {
        bad.push(`${tag}[${name}]`);
      }
      // HTML の style は、図（foreignObject）の中にだけ残る
      if (lower === "style" && el.namespaceURI === HTML_NS && !el.closest("foreignObject")) bad.push(`${tag}[style]`);
      if (lower === "id" && !value.startsWith(READER_ID_PREFIX)) bad.push(`${tag}[id=${value}]`);
      if (lower.startsWith("data-") && ![READER_ANCHOR_ATTR, "data-graphium-src", "data-graphium-href"].includes(lower)) {
        bad.push(`${tag}[${name}]`);
      }
      if (lower === "src" && !value.startsWith("/api/url/image-proxy?url=https%3A") && !value.startsWith("data:image/")) {
        bad.push(`${tag}[src=${value}]`);
      }
      if (lower === "href" || lower === "xlink:href") {
        const ok =
          value === "#" ||
          value.startsWith(`#${READER_ID_PREFIX}`) ||
          /^(?:https?:|mailto:)/i.test(value) ||
          value.startsWith("/api/url/image-proxy?url=https%3A") ||
          value.startsWith("data:image/");
        if (!ok) bad.push(`${tag}[${name}=${value}]`);
      }
      if (/url\(\s*['"]?(?!#)/i.test(value)) bad.push(`${tag}[${name}] remote url()`);
      if (/javascript:|vbscript:/i.test(value.replace(/\s+/g, ""))) bad.push(`${tag}[${name}] script url`);
    }
    // リンクは行き先を持ち、重ならない
    if (tag === "a") {
      if (!el.hasAttribute("href")) bad.push("a without href");
      for (let p = el.parentElement; p; p = p.parentElement) if (p.localName === "a") bad.push("nested a");
    }
  }
  return bad;
}

describe("buildReaderFragment: ふつうの記事はそのまま読める", () => {
  it("見出し・段落・リスト・表・引用・コードを残す", () => {
    const root = render(
      `<div class="page" id="readability-page-1"><h2 id="History">History</h2><p>Body <strong>bold</strong> <em>em</em> <code>x</code></p>` +
        `<ul><li>a</li></ul><ol start="3" type="a"><li value="5">b</li></ol><blockquote><p>q</p></blockquote><pre><code>line</code></pre>` +
        `<table><thead><tr><th id="h1" scope="col" colspan="2">A</th></tr></thead><tbody><tr><td headers="h1" rowspan="2">1</td></tr></tbody></table></div>`,
    );
    expect(root.querySelector("h2")?.textContent).toBe("History");
    expect(root.querySelector("ol")?.getAttribute("start")).toBe("3");
    expect(root.querySelector("ol")?.getAttribute("type")).toBe("a");
    expect(root.querySelector("li[value]")?.getAttribute("value")).toBe("5");
    expect(root.querySelector("th")?.getAttribute("colspan")).toBe("2");
    expect(root.querySelector("th")?.getAttribute("scope")).toBe("col");
    expect(root.querySelector("td")?.getAttribute("rowspan")).toBe("2");
    expect(root.querySelector("pre code")?.textContent).toBe("line");
    expect(violations(root)).toEqual([]);
  });

  it("外へのリンクは新しいタブ向けにし、行き先を保つ", () => {
    const root = render(`<p><a href="https://example.org/x?a=1#frag">abs</a> <a href="mailto:a@example.org">mail</a></p>`);
    const [abs, mail] = Array.from(root.querySelectorAll("a"));
    expect(abs.getAttribute("href")).toBe("https://example.org/x?a=1#frag");
    expect(abs.getAttribute("target")).toBe("_blank");
    expect(abs.getAttribute("rel")).toBe("noopener noreferrer");
    expect(mail.getAttribute("href")).toBe("mailto:a@example.org");
  });

  it("記事の中のリンクは控えの属性に移り、付け替えた id へたどれる", () => {
    const root = render(
      `<p><a href="#fn1" id="ref1">[1]</a></p><h2 id="History">History</h2><ol><li id="fn1">note <a href="#ref1">back</a></li></ol>` +
        `<p><a href="#%E6%B3%A8">ja</a></p><p id="注">jp</p>`,
    );
    const link = root.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("#");
    expect(link.getAttribute(READER_ANCHOR_ATTR)).toBe("fn1");
    expect(root.querySelector("li")?.getAttribute("id")).toBe(`${READER_ID_PREFIX}fn1`);
    expect(findReaderAnchorTarget(root, "fn1")?.tagName).toBe("LI");
    expect(findReaderAnchorTarget(root, "ref1")?.tagName).toBe("A");
    // 符号化された行き先は、復号した id にも当てる
    expect(findReaderAnchorTarget(root, "%E6%B3%A8")?.textContent).toBe("jp");
    expect(findReaderAnchorTarget(root, "missing")).toBeNull();
    expect(findReaderAnchorTarget(root, "")).toBeNull();
  });

  it("画像の大きさは、画面の読み方のまま残す（% と px）", () => {
    const size = (attrs: string) => {
      const img = render(`<img src="${PROXIED}" ${attrs}>`).querySelector("img")!;
      return [img.getAttribute("width"), img.getAttribute("height")];
    };
    expect(size(`width="100%" height="auto"`)).toEqual(["100%", null]);
    expect(size(`width="300px" height="200px"`)).toEqual(["300", "200"]);
    expect(size(`width=" 640 " height="480.5"`)).toEqual(["640", "480"]);
    expect(size(`width="50.5%" height="0"`)).toEqual(["50%", "0"]);
    // 100% を超える割合は 100% に、読めない値と大きすぎる値は落とす
    expect(size(`width="250%" height="-5"`)).toEqual(["100%", null]);
    expect(size(`width="10001" height="1e3"`)).toEqual([null, "1"]);
    expect(size(`width="calc(100%)" height="100vh"`)).toEqual([null, "100"]);
    expect(size(`width="99999999999" height="px"`)).toEqual([null, null]);
  });

  it("古い書き方の見た目の指定（印の形・折り返さないセル・列の幅）を残す", () => {
    const root = render(
      `<ul type="square"><li>a</li></ul><ul type="javascript:x"><li>b</li></ul><ol type="a"><li>c</li></ol><ol type="square"><li>d</li></ol>` +
        `<table><colgroup><col span="2" width="80"><col width="30%"><col width="x"></colgroup>` +
        `<tr><td nowrap="nowrap">1</td><th nowrap>2</th><td>3</td></tr></table>`,
    );
    expect(Array.from(root.querySelectorAll("ul, ol"), (el) => el.getAttribute("type"))).toEqual(["square", null, "a", null]);
    expect(Array.from(root.querySelectorAll("col"), (el) => el.getAttribute("width"))).toEqual(["80", "30%", null]);
    expect(Array.from(root.querySelectorAll("td, th"), (el) => el.getAttribute("nowrap"))).toEqual(["", "", null]);
    expect(violations(root)).toEqual([]);
  });

  it("表の headers は付け替えた id を指す", () => {
    const root = render(`<table><tr><th id="a">A</th><th id="b">B</th></tr><tr><td headers="a b">1</td></tr></table>`);
    expect(root.querySelector("td")?.getAttribute("headers")).toBe(`${READER_ID_PREFIX}a ${READER_ID_PREFIX}b`);
  });

  it("中継に向いた画像を残し、基底に合わせて解決する", () => {
    const web = render(`<img loading="eager" src="${PROXIED}" alt="a" width="300" height="200" data-x="1">`);
    const img = web.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(PROXIED);
    expect(img.getAttribute("alt")).toBe("a");
    expect(img.getAttribute("width")).toBe("300");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
    // 読み込みを遅らせる指定が、参照より先に並ぶ
    const names = img.getAttributeNames();
    expect(names.indexOf("loading")).toBeLessThan(names.indexOf("src"));

    const desktop = render(`<img src="${PROXIED}">`, { imageBase: "http://127.0.0.1:3001/api" });
    expect(desktop.querySelector("img")?.getAttribute("src")).toBe(
      "http://127.0.0.1:3001/api/url/image-proxy?url=https%3A%2F%2Fexample.org%2Fa.png",
    );
  });

  it("基底が無いときは画像を読み込まず、控えの属性に移す", () => {
    const root = render(`<img src="${PROXIED}"><svg><image href="${PROXIED}"/></svg>`, { imageBase: null });
    const img = root.querySelector("img")!;
    expect(img.hasAttribute("src")).toBe(false);
    expect(img.getAttribute("data-graphium-src")).toBe(PROXIED);
    const image = root.querySelector("image")!;
    expect(image.hasAttribute("href")).toBe(false);
    expect(image.getAttribute("data-graphium-href")).toBe(PROXIED);
  });

  it("data: の画像は画像の型だけ残す", () => {
    const root = render(
      `<img src="data:image/png;base64,AAAA"><img src="data:text/html,<script>1</script>"><img src="data:image/svg+xml,%3Csvg/%3E">`,
    );
    const srcs = Array.from(root.querySelectorAll("img")).map((i) => i.getAttribute("src"));
    expect(srcs).toEqual(["data:image/png;base64,AAAA", "data:image/svg+xml,%3Csvg/%3E"]);
  });

  it("図（SVG）の形と、図の中の参照を保つ", () => {
    const root = render(
      `<svg viewBox="0 0 10 10" class="fig"><defs><lineargradient id="g1"><stop offset="0" stop-color="red"/></lineargradient>` +
        `<clippath id="c1"><rect width="5" height="5"/></clippath></defs>` +
        `<rect width="10" height="10" fill="url(#g1)" clip-path="url(#c1)" stroke="URL(#g1)" mask="url(#a b)" marker-end="url( #g1 )"/><use href="#c1"/><use xlink:href="#g1"/>` +
        `<a href="https://example.org/svg"><text x="1" y="5">t</text></a></svg>`,
    );
    expect(root.querySelector("linearGradient")?.getAttribute("id")).toBe(`${READER_ID_PREFIX}g1`);
    const rect = root.querySelector("svg > rect")!;
    expect(rect.getAttribute("fill")).toBe(`url(#${READER_ID_PREFIX}g1)`);
    expect(rect.getAttribute("clip-path")).toBe(`url(#${READER_ID_PREFIX}c1)`);
    expect(rect.getAttribute("stroke")).toBe(`url(#${READER_ID_PREFIX}g1)`);
    // 付け替えられない形の参照は、アプリの側の id を指さないよう落とす
    expect(rect.hasAttribute("mask")).toBe(false);
    expect(rect.hasAttribute("marker-end")).toBe(false);
    const uses = Array.from(root.querySelectorAll("use"));
    expect(uses.map((u) => u.getAttribute("href"))).toEqual([`#${READER_ID_PREFIX}c1`, `#${READER_ID_PREFIX}g1`]);
    expect(uses[1].hasAttribute("xlink:href")).toBe(false);
    expect(root.querySelector("svg a")?.getAttribute("href")).toBe("https://example.org/svg");
    expect(root.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 10 10");
    expect(violations(root)).toEqual([]);
  });

  it("数式（MathML）を残す", () => {
    const root = render(
      `<p><math display="inline"><mrow><mi mathvariant="normal">x</mi><mo>=</mo><mfrac><mn>1</mn><mn>2</mn></mfrac></mrow>` +
        `<annotation encoding="application/x-tex">x=\\frac12</annotation></math></p>`,
    );
    expect(root.querySelector("mfrac")).not.toBeNull();
    expect(root.querySelector("mi")?.getAttribute("mathvariant")).toBe("normal");
    expect(root.querySelector("math")?.getAttribute("display")).toBe("inline");
    expect(violations(root)).toEqual([]);
  });

  it("古い整形済みテキストは pre にして文字で見せる", () => {
    const root = render(`<xmp><b>not bold</b> & <img src=x onerror=alert(1)></xmp>`);
    expect(root.querySelector("pre")?.textContent).toBe("<b>not bold</b> & <img src=x onerror=alert(1)>");
    expect(root.querySelector("b")).toBeNull();
    expect(root.querySelector("img")).toBeNull();
  });
});

describe("buildReaderFragment: サーバーと画面の読み方の差を突く入力", () => {
  // サーバーと画面で読み方が違っても、許可リストの外が画面に残らないことを確かめる
  const payloads: Record<string, string> = {
    "script": `<script>alert(1)</script><p>b</p>`,
    "svg の中の script と動き": `<svg><script>alert(1)</script><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="onload" to="alert(1)"/><a href="javascript:alert(1)"><text>t</text></a></svg>`,
    "svg の外部参照": `<svg><use href="https://attacker.example/x.svg#a"/><image href="https://attacker.example/t.gif"/><rect fill="url(https://attacker.example/f)"/><rect style="fill:url(https://attacker.example/s)"/><filter id="f"><feImage href="https://attacker.example/i"/></filter></svg>`,
    "svg の foreignObject の中の HTML": `<svg><foreignObject><iframe src="https://attacker.example/"></iframe><form><input></form><p onclick="alert(1)" style="position:fixed">t</p></foreignObject></svg>`,
    "math の annotation-xml": `<math><annotation-xml encoding="text/html"><img src=x onerror=alert(1)><style>*{display:none}</style></annotation-xml><mtext><img src=x onerror=alert(1)></mtext><mi href="javascript:alert(1)" xlink:href="javascript:alert(1)">x</mi></math>`,
    "名前空間をまたぐ入れ子": `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">`,
    "form と入力": `<form action="https://attacker.example/" method="post"><input name="q" value="v"><textarea>t</textarea><select><option>o</option></select><button formaction="https://attacker.example/">b</button></form>`,
    "属性": `<p onclick="alert(1)" style="position:fixed;inset:0;z-index:9999" class="fixed inset-0 z-50" name="x" data-x="1" is="x-y" slot="s" contenteditable="true" tabindex="0" draggable="true" accesskey="a" popover hidden inert autofocus>t</p>`,
    "独自要素": `<math-field>x</math-field><x-widget onclick="alert(1)">w</x-widget><graphium-app>g</graphium-app>`,
    "リンクのスキーム": `<a href="javascript:alert(1)">j</a><a href="JaVa&#9;ScRiPt:alert(1)">j2</a><a href="data:text/html,<script>alert(1)</script>">d</a><a href="file:///etc/passwd">f</a><a href="smb://host/share">s</a><a href="//attacker.example/x">p</a><a href="/Graphium/other">r</a><a href="vbscript:x">v</a>`,
    "画像の参照": `<img src="https://attacker.example/t.gif"><img src="http://127.0.0.1:3001/api/storage/media/x"><img src="/api/url/image-proxy?url=http%3A%2F%2F169.254.169.254%2F"><img src="/api/storage/media/abc"><img srcset="https://attacker.example/t.gif 1x" src="${PROXIED}"><img src="//attacker.example/t.gif"><img src="x" onerror="alert(1)">`,
    "埋め込みと枠": `<iframe srcdoc="<script>alert(1)</script>"></iframe><object data="https://attacker.example/"></object><embed src="https://attacker.example/"><frameset><frame src="https://attacker.example/"></frameset><applet code="x"></applet><portal src="https://attacker.example/"></portal>`,
    "メディア": `<video src="https://attacker.example/v.mp4" poster="https://attacker.example/p.png" autoplay></video><audio src="https://attacker.example/a.mp3"></audio><picture><source srcset="https://attacker.example/s.png"><img src="${PROXIED}"></picture>`,
    "head 向けの要素": `<title>t</title><base href="https://attacker.example/"><meta http-equiv="refresh" content="0;url=https://attacker.example/"><link rel="stylesheet" href="https://attacker.example/a.css"><style>@import url(https://attacker.example/a.css);</style>`,
    "template と noscript": `<template><img src=x onerror=alert(1)></template><noscript><p title="</noscript><img src=x onerror=alert(1)>">n</p></noscript>`,
    "body と html の属性": `<body onload="alert(1)" class="fixed"><html onclick="alert(1)"><p>t</p>`,
    "plaintext": `<p>a</p><plaintext><img src=x onerror=alert(1)>`,
    "アプリの名前に重なる id": `<p id="__TAURI_INTERNALS__">a</p><a id="google" href="https://attacker.example/">g</a><div id="root">r</div><img id="process" src="${PROXIED}">`,
  };

  for (const [label, html] of Object.entries(payloads)) {
    it(`許可リストの外は残らない: ${label}`, () => {
      const root = render(html);
      expect(violations(root)).toEqual([]);
      // 清めた木を文字列に戻して読み直しても、新しい要素は生まれない（差し込むのは木のほうだが、念のため）
      const again = render(root.innerHTML);
      expect(violations(again)).toEqual([]);
    });
  }

  it("記事の id は、アプリの画面の名前に重ならない", () => {
    document.body.appendChild(render(payloads["アプリの名前に重なる id"]));
    try {
      expect(document.getElementById("__TAURI_INTERNALS__")).toBeNull();
      expect(document.getElementById("google")).toBeNull();
      expect(document.getElementById("root")).toBeNull();
      expect("__TAURI_INTERNALS__" in window).toBe(false);
      expect("google" in window).toBe(false);
    } finally {
      document.body.replaceChildren();
    }
  });

  it("中継のパスでも、行き先が https でなければ残さない", () => {
    const root = render(payloads["画像の参照"]);
    const srcs = Array.from(root.querySelectorAll("img")).map((i) => i.getAttribute("src"));
    expect(srcs).toEqual([PROXIED]);
  });

  it("リンクは http / https / mailto 以外の行き先を持たない", () => {
    const root = render(payloads["リンクのスキーム"]);
    // 行き先を残せないリンクは、リンクごと外して文字だけ残す
    expect(root.querySelector("a")).toBeNull();
    expect(root.textContent).toBe("jj2dfsprv");
  });

  it("深い入れ子でも落ちない", () => {
    // ブラウザのパーサは 512 段で打ち切るので、この枝切りが働くのはテストの環境だけ
    const depth = 650;
    const root = render(`${"<div>".repeat(depth)}deep${"</div>".repeat(depth)}<p>tail</p>`);
    expect(root.textContent).toContain("tail");
    expect(root.textContent).not.toContain("deep");
  });

  it("画面の文書に差し込む断片は、画面の文書の持ち物になる", () => {
    const fragment = buildReaderFragment(`<p>a</p>`, WEB);
    expect(fragment.ownerDocument).toBe(document);
    expect(fragment.firstChild?.ownerDocument).toBe(document);
  });
});

describe("buildReaderFragment: 押した場所の行き先は 1 つに決まる", () => {
  const OUT = "https://example.org/out";
  const links = (root: Element) => Array.from(root.querySelectorAll("a")).map((a) => a.getAttribute("href"));

  it("リンクの中のリンクは、名前空間をまたいでも内側を外す", () => {
    for (const html of [
      `<svg><a href="${OUT}"><foreignObject><a><div>t</div></a></foreignObject></a></svg>`,
      `<svg><a href="${OUT}"><foreignObject><a href="https://example.org/in">t</a></foreignObject></a></svg>`,
      `<svg><a href="${OUT}"><g><a href="https://example.org/in"><text>t</text></a></g></a></svg>`,
      `<a href="${OUT}"><svg><a href="https://example.org/in"><text>t</text></a></svg></a>`,
      `<a href="${OUT}"><svg><foreignObject><a href="#x">t</a></foreignObject></svg></a>`,
      `<a href="${OUT}"><table><tr><td><a href="https://example.org/in">t</a></td></tr></table></a>`,
    ]) {
      const root = render(html);
      expect(links(root), html).toEqual([OUT]);
      expect(root.textContent, html).toBe("t");
      expect(violations(root), html).toEqual([]);
    }
  });

  it("行き先の無い a は中身だけ残す。内側のリンクは生きる", () => {
    const root = render(`<p><a>plain</a> <a title="note">titled</a></p><svg><a><a href="${OUT}"><text>t</text></a></a></svg>`);
    expect(links(root)).toEqual([OUT]);
    expect(root.querySelector('span[title="note"]')?.textContent).toBe("titled");
    expect(root.textContent).toBe("plain titledt");
  });

  it("行き先の無い a が移動先（id）なら、入れ物に移して移動先を保つ", () => {
    const root = render(`<p><a href="#fn1">[1]</a></p><p><a id="fn1">note</a></p>`);
    expect(findReaderAnchorTarget(root, "fn1")?.tagName).toBe("SPAN");
    expect(findReaderAnchorTarget(root, "fn1")?.textContent).toBe("note");
  });

  it("図の中のリンクをやめても、図の形は保つ", () => {
    const root = render(`<svg><a transform="translate(3,4)" fill="red"><rect width="1" height="1"/></a><text><a fill="blue">label</a></text></svg>`);
    expect(root.querySelector("g")?.getAttribute("transform")).toBe("translate(3,4)");
    expect(root.querySelector("g rect")).not.toBeNull();
    expect(root.querySelector("tspan")?.textContent).toBe("label");
    expect(root.querySelector("tspan")?.getAttribute("fill")).toBe("blue");
  });

  it("use が複製する範囲のリンクは残さない（複製の中のリンクは、クリックを受ける側から見えない）", () => {
    for (const html of [
      `<svg><defs><a id="x" href="${OUT}"><rect width="9" height="9"/></a></defs><use href="#x"/></svg>`,
      `<svg><defs><g id="x"><a href="${OUT}"><rect width="9" height="9"/></a></g></defs><use xlink:href="#x"/></svg>`,
      `<svg><symbol id="x"><a href="${OUT}"><rect width="9" height="9"/></a></symbol><use href="#x"/></svg>`,
      `<svg><defs><a id="x" href="${OUT}"><rect width="9" height="9"/></a><g id="y"><use href="#x"/></g></defs><use href="#y"/></svg>`,
    ]) {
      const root = render(html);
      expect(root.querySelector("a"), html).toBeNull();
      expect(root.querySelector("rect"), html).not.toBeNull();
    }
    // use が指していないリンクと、use で複製する図はそのまま
    const root = render(`<svg><defs><path id="i" d="M0 0"/></defs><use href="#i"/><a href="${OUT}"><text>t</text></a></svg>`);
    expect(links(root)).toEqual([OUT]);
    expect(root.querySelector("use")?.getAttribute("href")).toBe(`#${READER_ID_PREFIX}i`);
  });

  it("% を含む use の参照は残さない（どの id を複製するかがブラウザによって違う）", () => {
    for (const [ref, id] of [
      ["#%41%", "A%"],
      ["#%41%zz", "A%zz"],
      ["#%41%4", "A%4"],
      ["#%2541%", "%41%"],
      ["#%e3%81%82%", "あ%"],
      ["#%E5%9B%B3", "図"],
    ]) {
      for (const attr of ["href", "xlink:href"]) {
        const root = render(`<svg><defs><a id="${id}" href="${OUT}"><rect width="9" height="9"/></a></defs><use ${attr}="${ref}"/></svg>`);
        const use = root.querySelector("use");
        expect(use, ref).not.toBeNull();
        expect(use?.hasAttribute("href"), ref).toBe(false);
        expect(use?.hasAttribute("xlink:href"), ref).toBe(false);
      }
    }
    // 符号化していない日本語の参照は、これまでどおり図を複製する
    const root = render(`<svg><defs><path id="図" d="M0 0"/></defs><use href="#図"/></svg>`);
    expect(root.querySelector("use")?.getAttribute("href")).toBe(`#${READER_ID_PREFIX}図`);
  });
});

describe("buildReaderFragment: 符号化していない data 画像は、元の値のまま置く", () => {
  const svg = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'>\n  <rect width='10' height='10' fill='red'/></svg>`;

  it("空白と改行を含む SVG が壊れない", () => {
    const root = render("<p></p>");
    const img = document.createElement("img");
    img.setAttribute("src", svg);
    const out = render(img.outerHTML);
    expect(root.querySelector("img")).toBeNull();
    expect(out.querySelector("img")?.getAttribute("src")).toBe(svg);
    const inSvg = render(`<svg><image href="data:image/svg+xml,&lt;svg viewBox='0 0 1 1'/&gt;"/></svg>`);
    expect(inSvg.querySelector("image")?.getAttribute("href")).toBe("data:image/svg+xml,<svg viewBox='0 0 1 1'/>");
  });

  it("画像でない行き先は、空白や制御文字を混ぜても通らない", () => {
    for (const src of [
      "java&#9;script:alert(1)",
      "jav&#10;ascript:alert(1)",
      " &#1;javascript:alert(1)",
      "da&#9;ta:text/html,x",
      "&#127;data:image/png;base64,AAAA",
      "data:image/png&#32;x;base64,AAAA",
    ]) {
      expect(render(`<img src="${src}">`).querySelector("img"), src).toBeNull();
    }
  });

  it("途中に空白が長く続く値でも、時間が長さの 2 乗にならない", () => {
    const value = `data:image/svg+xml,${" ".repeat(300_000)}x`;
    const started = performance.now();
    expect(render(`<img src="${value}">`).querySelector("img")?.getAttribute("src")).toBe(value);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("buildReaderFragment: 日本語の見出しへの記事内リンク", () => {
  const heading = "来歴の記録と知識の組み立て方についての長い見出しの例その一";

  it("符号化すると 200 字を超える行き先でも、移動できる", () => {
    const encoded = encodeURIComponent(heading);
    expect(encoded.length).toBeGreaterThan(200);
    const root = render(`<p><a href="#${encoded}">go</a></p><h2 id="${heading}">h</h2>`);
    expect(root.querySelector("a")?.getAttribute(READER_ANCHOR_ATTR)).toBe(encoded);
    expect(findReaderAnchorTarget(root, encoded)?.tagName).toBe("H2");
  });

  it("符号化されたままの id も、そのまま移動できる", () => {
    const encoded = encodeURIComponent(heading);
    const root = render(`<p><a href="#${encoded}">go</a></p><h2 id="${encoded}">h</h2>`);
    expect(findReaderAnchorTarget(root, encoded)?.tagName).toBe("H2");
  });

  it("復号した名前が 200 字超・元の文字列が 2000 字超・復号できない行き先は使わない", () => {
    for (const name of ["a".repeat(201), "%41".repeat(700), "100%"]) {
      expect(render(`<a href="#${name}">x</a>`).querySelector("a"), name.slice(0, 20)).toBeNull();
    }
    expect(render(`<a href="#${"a".repeat(200)}">x</a>`).querySelector("a")).not.toBeNull();
  });
});

describe("buildReaderFragment: 図（foreignObject）の中の HTML の style", () => {
  const style = (html: string) =>
    render(`<svg><foreignObject><div style="${html}">t</div></foreignObject></svg>`).querySelector("div")?.getAttribute("style") ?? "";

  it("図の中の文字の位置と見た目は残す", () => {
    const out = style("display: flex; align-items: center; justify-content: center; width: 118px; height: 1px; padding-top: 30px; margin-left: 1px; font-size: 12px; font-family: Helvetica; line-height: 1.2; white-space: normal; box-sizing: border-box");
    for (const decl of ["display: flex", "align-items: center", "justify-content: center", "width: 118px", "height: 1px", "padding-top: 30px", "margin-left: 1px", "font-size: 12px", "font-family: Helvetica", "line-height: 1.2", "white-space: normal", "box-sizing: border-box"]) {
      expect(out).toContain(decl);
    }
  });

  it("重なりや変形を作る性質と、外を読む値は残さない", () => {
    const out = style(
      "position: fixed; z-index: 9999; transform: scale(100); filter: blur(1px); content: 'x'; cursor: pointer; " +
        "background-image: url(https://example.org/a.png); background: url(https://example.org/b.png); " +
        "width: var(--w); color: red; overflow: scroll; font-family: '<x>'",
    );
    expect(out).toContain("color: red");
    expect(out).not.toMatch(/position|z-index|transform|filter|content|cursor|url\(|var\(|scroll|</);
    expect(style("overflow: hidden")).toContain("hidden");
  });

  it("図の外の HTML と、図の外に出た後の要素には style を残さない", () => {
    const root = render(`<div style="color:red">a</div><svg><foreignObject><p style="color:red">b</p></foreignObject></svg><p style="color:red">c</p>`);
    expect(Array.from(root.querySelectorAll("[style]")).map((e) => e.textContent)).toEqual(["b"]);
  });
});

describe("rewriteLocalUrlRefs", () => {
  const p = READER_ID_PREFIX;
  it("閉じた参照だけを向け直す", () => {
    expect(rewriteLocalUrlRefs("url(#a) url( #b ) URL(#c)")).toBe(`url(#${p}a) url(#${p}b) url(#${p}c)`);
    expect(rewriteLocalUrlRefs("url(#x url(#y)")).toBe(`url(#x url(#${p}y)`);
    expect(rewriteLocalUrlRefs("url(#aurl( #b)")).toBe(`url(#aurl(#${p}b)`);
  });
  it("閉じの無い開きが並んでも固まらない", () => {
    const value = "url(#a".repeat(50_000);
    const start = performance.now();
    expect(rewriteLocalUrlRefs(value)).toBe(value);
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});
