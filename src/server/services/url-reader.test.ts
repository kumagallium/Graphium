import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  extractReaderFromHtml,
  sanitizeReaderHtml,
  extractLeadImage,
  getCachedReaderArticle,
  setCachedReaderArticle,
  clearReaderCache,
  fetchAsReaderArticle,
} from "./url-reader";
import { setHostResolverForTest } from "./safe-fetch";
import { escapeAmpersandsInAttributes } from "./linkedom-attr-escape";
import { host } from "../host/index";

// guardedFetch は fetchPinned を持つ端末では標準の fetch を通らない。このファイルの試験は globalThis.fetch の
// 差し替えで応答を作るので、外しておく（アドレスの固定は safe-fetch.test.ts と pinned-fetch.test.ts で確かめる）
host.net.fetchPinned = undefined;

const ARTICLE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>How Provenance Shapes Knowledge</title>
    <meta property="og:title" content="How Provenance Shapes Knowledge" />
    <meta name="author" content="Jane Doe" />
    <meta property="og:site_name" content="Example Blog" />
  </head>
  <body>
    <nav>Site Navigation</nav>
    <header>Top banner</header>
    <article>
      <h1>How Provenance Shapes Knowledge</h1>
      <p>Provenance is not metadata. It is the substance of how knowledge is built up over time, paragraph by paragraph, decision by decision, from messy lab notes into stable theorems.</p>
      <p>If you cannot trace a claim back to the act that produced it, you do not have knowledge. You have folklore decorated with citations.</p>
      <p>This article argues that progressive disclosure is the only way to make this tractable for human readers, who can hold maybe seven things in working memory at a time.</p>
      <p>The rest of this piece walks through three layers of labels we have settled on after eighteen months of iteration in Graphium.</p>
    </article>
    <footer>Site footer</footer>
  </body>
</html>`;

describe("extractReaderFromHtml", () => {
  it("Readability で本文を抽出してタイトルを返す", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/article");
    expect(article.title).toBe("How Provenance Shapes Knowledge");
    expect(article.textContent).toContain("Provenance is not metadata");
    expect(article.textContent).toContain("progressive disclosure");
  });

  it("nav / header / footer は本文 textContent に含まれない", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/article");
    expect(article.textContent).not.toContain("Site Navigation");
    expect(article.textContent).not.toContain("Top banner");
    expect(article.textContent).not.toContain("Site footer");
  });

  it("siteName と lang を返す", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/article");
    expect(article.siteName).toBe("Example Blog");
    expect(article.lang).toBe("en");
  });

  it("byline を返す（meta[name=author] から）", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/article");
    expect(article.byline).toBe("Jane Doe");
  });

  it("content (HTML) と textContent の両方を返す", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/article");
    expect(article.content.length).toBeGreaterThan(0);
    expect(article.textContent.length).toBeGreaterThan(0);
    expect(article.content).toContain("<p");
    expect(article.textContent).not.toContain("<p");
  });

  it("本文が抽出不能な HTML では 422 を throw する", () => {
    // 本文要素がなく、Readability が null か空 content を返す形
    const empty = "<html><head><title>T</title></head><body></body></html>";
    let caught: unknown = null;
    try {
      extractReaderFromHtml(empty, "https://example.com/x");
    } catch (e) {
      caught = e;
    }
    expect(caught).not.toBeNull();
    const err = caught as { status: number; message: string };
    expect(err.status).toBe(422);
  });
});

describe("fetchAsReaderArticle (bot protection)", () => {
  // 実際の DNS に出ないよう、名前解決は公開アドレスに固定する
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  function stubFetch(status: number, headers: Record<string, string>) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status, headers }) as Response,
    );
  }

  it("Cloudflare の cf-mitigated: challenge を「ボット保護」と説明する", async () => {
    stubFetch(403, { "cf-mitigated": "challenge", server: "cloudflare" });
    await expect(fetchAsReaderArticle("https://blocked.example.com/a")).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("bot protection"),
    });
  });

  it("server: cloudflare + 403 でもボット保護として扱う（cf-mitigated 無し）", async () => {
    stubFetch(403, { server: "cloudflare" });
    await expect(fetchAsReaderArticle("https://blocked.example.com/b")).rejects.toMatchObject({
      message: expect.stringContaining("bot protection"),
    });
  });

  it("ボット保護でない通常の 403 は従来どおり Fetch failed メッセージ", async () => {
    stubFetch(403, { server: "nginx" });
    await expect(fetchAsReaderArticle("https://plain.example.com/c")).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Fetch failed: 403"),
    });
  });

  it("content-type が application/pdf なら code:'pdf' を付けて投げる（ルートが PdfViewer 表示へ回すシグナル）", async () => {
    stubFetch(200, { "content-type": "application/pdf" });
    await expect(fetchAsReaderArticle("https://example.com/paper.pdf")).rejects.toMatchObject({
      status: 400,
      code: "pdf",
    });
  });
});

describe("fetchAsReaderArticle（読む量の上限）", () => {
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  it("HTML でない種類は、本文を読まずに断る", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body, { status: 200, headers: { "content-type": "video/mp4" } }));
    await expect(fetchAsReaderArticle("https://media.example.com/big.mp4")).rejects.toMatchObject({ status: 422 });
    expect(pulled).toBeLessThan(5);
  });

  it("大きすぎる HTML は、上限で読むのをやめて断る", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(97));
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    );
    await expect(fetchAsReaderArticle("https://big.example.com/a")).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining("too large"),
    });
    // 8 MB の上限を少し超えた所で止まる（終わりの無い応答を読み続けない）
    expect(pulled).toBeLessThan(16);
  });
});

describe("extractReaderFromHtml（木の形の上限）", () => {
  const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;

  it("深すぎる入れ子のページは、抽出に回さずに断る（細工したページでサーバーを止めない）", () => {
    const depth = 3000;
    const html = `<!doctype html><html><body><article>${"<div>".repeat(depth)}${para.repeat(4)}${"</div>".repeat(depth)}</article></body></html>`;
    const started = performance.now();
    expect(() => extractReaderFromHtml(html, "https://deep.example.com/a")).toThrow(
      expect.objectContaining({ status: 422 }),
    );
    // 上限が無いと、この入力の抽出が重くなる
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("ふつうの深さの記事は読める", () => {
    const depth = 60;
    const html = `<!doctype html><html><head><title>T</title></head><body>${"<div>".repeat(depth)}<article><h1>H</h1>${para.repeat(4)}</article>${"</div>".repeat(depth)}</body></html>`;
    expect(extractReaderFromHtml(html, "https://ok.example.com/a").textContent).toContain("Provenance");
  });

  const page = (body: string) =>
    `<!doctype html><html><head><title>T</title></head><body><article><h1>H</h1>${para.repeat(4)}${body}${para}</article></body></html>`;
  const tooLarge = expect.objectContaining({ status: 422, message: expect.stringContaining("too large or too deeply") });

  it("上限内の深さの枝が多数繰り返されるページは、深さの合計で断る", () => {
    const chain = "<div>".repeat(250) + "x" + "</div>".repeat(250);
    const started = performance.now();
    expect(() => extractReaderFromHtml(page(chain.repeat(200)), "https://deep.example.com/a")).toThrow(tooLarge);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("1 万行を超える表は読める（要素数の上限内）", () => {
    const row = `<tr>${"<td>value 12</td>".repeat(8)}</tr>`;
    const html = page(`<table><tbody>${row.repeat(13_000)}<tr><td>last row marker</td></tr></tbody></table>`);
    // 見たいのは要素数の上限。端末が混んでいるときに時間の上限へ掛からないよう、ここでは外す
    const article = extractReaderFromHtml(html, "https://table.example.com/a", { softMs: Infinity, hardMs: Infinity });
    expect(article.textContent).toContain("last row marker");
    expect(article.content.match(/<tr/g)?.length).toBe(13_001);
  }, 60_000);

  it("要素数の上限を超えるページは断る", () => {
    expect(() => extractReaderFromHtml(page("<br>".repeat(150_001)), "https://many.example.com/a")).toThrow(tooLarge);
  });

  it("同じ階層に要素が非常に多いページは、抽出の中の失敗ではなく「大きすぎる」として断る", () => {
    const html = `<!doctype html><html><body>${"<div></div>".repeat(130_000)}</body></html>`;
    expect(() => extractReaderFromHtml(html, "https://flat.example.com/a")).toThrow(tooLarge);
  }, 60_000);

  const nested = (depth: number, inner: string) => "<div>".repeat(depth) + inner + "</div>".repeat(depth);

  it("深い所でコメントや処理命令に区切られた文字は、つなげてから抽出する（時間が節の数で伸びない）", () => {
    for (const unit of ["x<!---->", "x<?a?>", "x</zz>"]) {
      const started = performance.now();
      const article = extractReaderFromHtml(page(nested(250, `${unit.repeat(10_000)}end marker`)), "https://split.example.com/a");
      expect(performance.now() - started, unit).toBeLessThan(10_000);
      expect(article.textContent, unit).toContain(`${"x".repeat(10_000)}end marker`);
    }
  }, 120_000);

  it("深い所に長い文字があるページは、要素が少なくても断る", () => {
    for (const unit of ["abcdefg", "a  \n "]) {
      const started = performance.now();
      const html = page(nested(250, unit.repeat(40_000)));
      expect(() => extractReaderFromHtml(html, "https://long.example.com/a"), unit).toThrow(tooLarge);
      expect(performance.now() - started, unit).toBeLessThan(5000);
    }
  });

  it("ふつうの深さの長い記事と、大きな script は読める", () => {
    const long = `<p>${"word, ".repeat(300_000)}end marker</p>`;
    const script = `<script>${"var a = 1;".repeat(300_000)}</script>`;
    const article = extractReaderFromHtml(page(nested(15, `${long}${script}`)), "https://long.example.com/b");
    expect(article.textContent).toContain("end marker");
  }, 60_000);
});

describe("extractReaderFromHtml（読み込みと抽出が伸びる形）", () => {
  const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
  const page = (body: string, head = "") =>
    `<!doctype html><html><head><title>T</title>${head}</head><body><article><h1>H</h1>${para.repeat(4)}${body}</article></body></html>`;
  const read = (html: string) => extractReaderFromHtml(html, "https://ok.example.com/a");
  const tooLarge = expect.objectContaining({ status: 422, message: expect.stringContaining("too large or too deeply") });
  /** 上限で断る（柔らかい上限より前に終わる） */
  const refusesQuickly = (html: string) => {
    const started = performance.now();
    expect(() => read(html)).toThrow(tooLarge);
    expect(performance.now() - started).toBeLessThan(8000);
  };

  it("深い所の属性が非常に多い要素は断る", () => {
    const attrs = Array.from({ length: 60_000 }, (_, i) => `a${i}`).join(" ");
    refusesQuickly(page(`${"<div>".repeat(248)}<span ${attrs}>x</span>${"</div>".repeat(248)}`));
  });

  it("名前の側が長い meta は抽出に渡さず、すぐ読める", () => {
    const blanks = " ".repeat(60_000);
    const started = performance.now();
    const article = read(page("", `<meta property="${blanks}" content="x"><meta name="${blanks}" content="y">`));
    expect(performance.now() - started).toBeLessThan(8000);
    expect(article.textContent).toContain("Provenance");
  });

  it.each([
    ["閉じないタグ", "<div>".repeat(120_000)],
    ["引用符の中の />", '<div title="/>">'.repeat(120_000)],
  ])("%sの深い入れ子は、読み込む前に断る", (_, body) => {
    refusesQuickly(page(body));
  });

  it.each([
    ["対応の無い閉じタグとの交互", "<div></x>".repeat(60_000)],
    ["自己終了の div", "<div/>".repeat(60_000)],
    ["textarea の中の script のあと", `<textarea><script></textarea>${"<div>".repeat(100_000)}`],
    ["深い所の対応の無い閉じタグ", `${"<div>".repeat(200)}${"</x>".repeat(2_000_000)}`],
  ])("%sは、読み込む前に断る", (_, body) => {
    refusesQuickly(page(body));
  });

  it("ふつうのページ、閉じタグを省いた li、script の中の <div は通る", () => {
    const row = '<div class="a" id="b" data-x="c">x</div>';
    const ordinary = "<div>".repeat(14) + row.repeat(2000) + "</div>".repeat(14);
    expect(read(page(ordinary)).textContent).toContain("Provenance");
    expect(read(page(`<ul>${"<li>item".repeat(5000)}</ul>`)).textContent).toContain("Provenance");
    expect(read(page(`<script>var s = "${"<div".repeat(30_000)}";</script>`)).textContent).toContain("Provenance");
    expect(read(page(`<!-- ${"<div>".repeat(30_000)} -->`)).textContent).toContain("Provenance");
  });
});

describe("extractReaderFromHtml（上限は文書の全体に掛かる）", () => {
  const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
  const art = `<article><h1>H</h1>${para}${para}</article>`;
  const tooLarge = expect.objectContaining({ status: 422, message: expect.stringContaining("too large or too deeply") });
  const nested = (depth: number, inner: string) => "<div>".repeat(depth) + inner + "</div>".repeat(depth);

  // 同じ中身を <html> の中と外に置く形。どれも同じ判定になる
  const shapes: Record<string, (extra: string) => string> = {
    "<html> の中": (x) => `<!doctype html><html><head><title>T</title></head><body>${art}${x}</body></html>`,
    "<br> が先": (x) => `<br><html><head><title>T</title></head><body>${art}${x}</body></html>`,
    "知らない要素が先": (x) => `<x></x><html><head></head><body>${art}${x}</body></html>`,
    "<meta> が先": (x) => `<!doctype html><meta charset=utf-8><html><head></head><body>${art}${x}</body></html>`,
    "<div> が先": (x) => `<div></div><html><head></head><body>${art}${x}</body></html>`,
    "</html> の後ろ": (x) => `<!doctype html><html><head></head><body>${art}</body></html>${x}`,
    "早く閉じた後ろ": (x) => `</body></html>${art}${x}`,
  };

  it("<html> より前や後ろに置いた中身も、中に置いたときと同じ上限で断る", () => {
    for (const extra of [nested(300, "x"), nested(250, "x").repeat(200), nested(250, "word ".repeat(10_000))]) {
      for (const [name, shape] of Object.entries(shapes)) {
        const started = performance.now();
        expect(() => extractReaderFromHtml(shape(extra), "https://out.example.com/a"), name).toThrow(tooLarge);
        expect(performance.now() - started, name).toBeLessThan(5000);
      }
    }
  }, 60_000);

  it("<html> の外の深い所にある区切られた文字も、つなげてから抽出する", () => {
    const html = `<br><html><head><title>T</title></head><body>${nested(250, `${para}${"x<!---->".repeat(10_000)}end marker`)}</body></html>`;
    const started = performance.now();
    const article = extractReaderFromHtml(html, "https://out.example.com/b");
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(article.textContent).toContain("end marker");
  }, 60_000);

  it("文書型の宣言や空白が先にある、ふつうのページはこれまでどおり読める", () => {
    const html = `\n  <!-- c -->\n<!doctype html>\n<html lang="ja">\n<head><title>T</title></head>\n<body>${art}</body>\n</html>\n`;
    const article = extractReaderFromHtml(html, "https://ok.example.com/a");
    expect(article.textContent).toContain("Provenance");
    expect(article.lang).toBe("ja");
  });
});

describe("extractReaderFromHtml（整形の空白は文字の量に数え込まない）", () => {
  const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
  const tooLarge = expect.objectContaining({ status: 422, message: expect.stringContaining("too large or too deeply") });
  const nested = (depth: number, inner: string) => "<div>".repeat(depth) + inner + "</div>".repeat(depth);
  const page = (body: string) =>
    `<!doctype html><html><head><title>T</title></head><body><article><h1>H</h1>${para}${para}${body}${para}</article></body></html>`;

  it("字下げした大きいページは読める", () => {
    const pad = " ".repeat(100);
    const items = Array.from({ length: 20_000 }, (_, i) => `\n${pad}<p>item ${i}, value</p>`).join("");
    const html = `<!doctype html><html><head><title>T</title></head><body>${nested(22, items)}</body></html>`;
    expect(extractReaderFromHtml(html, "https://pretty.example.com/a").textContent).toContain("item 19999, value");
  }, 60_000);

  it("深い所の空白だけの長い文字は、詰めてから抽出する", () => {
    for (const blank of [" ".repeat(2_000_000), "  \n <!---->".repeat(20_000)]) {
      const started = performance.now();
      const article = extractReaderFromHtml(page(nested(250, `${blank}<b>end marker</b>`)), "https://blank.example.com/a");
      expect(performance.now() - started).toBeLessThan(10_000);
      expect(article.textContent).toContain("end marker");
      expect(article.content.length).toBeLessThan(20_000);
    }
  }, 60_000);

  it("詰めない場所の長い空白と、文字の混じる長い空白は、これまでどおり上限に数える", () => {
    const spaces = " ".repeat(2_000_000);
    for (const inner of [`a${spaces}`, `<pre>${spaces}</pre>`, `<textarea>${spaces}</textarea>`]) {
      expect(() => extractReaderFromHtml(page(nested(250, inner)), "https://blank.example.com/b")).toThrow(tooLarge);
    }
  });

  it("色分けされたコードの字下げは変わらない（pre の中の要素の間の空白・古い listing）", () => {
    const S = (t: string) => `<span class="k">${t}</span>`;
    const code = `${S("def")} ${S("f")}:\n    ${S("return")}\n\n\n        ${S("x")}`;
    const plain = `<span>def</span> <span>f</span>:\n    <span>return</span>\n\n\n        <span>x</span>`;
    for (const [open, close] of [["<pre>", "</pre>"], ["<pre><code>", "</code></pre>"], ["<div><pre><code>", "</code></pre></div>"], ["<listing>", "</listing>"]]) {
      const article = extractReaderFromHtml(page(`${para}${open}${code}${close}${para}`), "https://code.example.com/a");
      expect(article.content, open).toContain(plain);
    }
  });

  it("pre の中の空白は変わらない", () => {
    const pre = "<pre><span>def f():</span>\n    <span>return</span>\n\n\t<span>x</span>    </pre>";
    expect(extractReaderFromHtml(page(pre), "https://pre.example.com/a").content).toContain(pre);
  });
});

describe("extractReaderFromHtml（長い題と見出し）", () => {
  const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
  const words = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => prefix + i.toString(36)).join(" ");
  const page = (head: string, body: string) =>
    `<!doctype html><html><head>${head}</head><body><article>${body}${para}${para}</article></body></html>`;
  const long = words("a", 100_000);

  it("長い題と長い見出しがそろっても、時間が語数の 2 乗で伸びない", () => {
    const jsonLd = JSON.stringify({ "@context": "https://schema.org", "@type": "Article", name: long, headline: words("c", 100_000) });
    for (const head of [
      `<title>${long}</title>`,
      `<title>T</title><meta property="og:title" content="${long}">`,
      `<title>${long}</title><script type="application/ld+json">${jsonLd}</script>`,
    ]) {
      for (const tag of ["h1", "h2"]) {
        const started = performance.now();
        const article = extractReaderFromHtml(page(head, `<${tag}>${words("b", 100_000)}</${tag}>`), "https://title.example.com/a");
        expect(performance.now() - started, tag).toBeLessThan(5000);
        expect(article.title.length, tag).toBeLessThanOrEqual(300);
      }
    }
  }, 120_000);

  it("300 字を超える h1 は見出しにせず、中身は残す", () => {
    const heading = `${words("h", 100)} end-of-heading`;
    const article = extractReaderFromHtml(
      page("<title>A short article title here</title>", `<h1>${heading}</h1>`),
      "https://title.example.com/b",
    );
    expect(article.content).toContain("end-of-heading");
    expect(article.content).not.toMatch(/<h[12][ >]/);
  });

  it("ふつうの題と見出しは変わらない", () => {
    const article = extractReaderFromHtml(
      page("<title>How Provenance Shapes Knowledge</title>", "<h1>A different top heading</h1>"),
      "https://title.example.com/c",
    );
    expect(article.title).toBe("How Provenance Shapes Knowledge");
    expect(article.content).toMatch(/<h2>A different top heading<\/h2>/);
  });
});

describe("extractReaderFromHtml（上限を掛ける中身と、抽出が読む中身をそろえる）", () => {
  const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
  const words = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => prefix + i.toString(36)).join(" ");
  const nest = (times: number, open: string, close: string, inner: string) => open.repeat(times) + inner + close.repeat(times);
  const page = (head: string, body: string) =>
    `<!doctype html><html><head>${head}</head><body><article>${para}${para}${body}</article></body></html>`;
  const timed = (html: string) => {
    const started = performance.now();
    const article = extractReaderFromHtml(html, "https://scope.example.com/a");
    expect(performance.now() - started).toBeLessThan(10_000);
    return article;
  };

  it("template の中の長い題と見出しは、題の突き合わせに使われない", () => {
    const jsonLd = JSON.stringify({ "@context": "https://schema.org", "@type": "Article", name: words("n", 60_000), headline: words("h", 60_000) });
    const script = `<script type="application/ld+json">${jsonLd}</script>`;
    timed(page(`<template><title>${words("t", 60_000)}</title></template>${script}`, ""));
    timed(page(`<title>abc</title>${script}`, `<template><h1>${words("t", 60_000)}</h1></template>`));
  }, 120_000);

  it("入れ子の見出しの中の大きな script / style を、繰り返し読み直さない", () => {
    const big = "a ".repeat(512 * 1024);
    for (const inner of [`<script>${big}</script>`, `<style>${big}</style>`]) {
      const article = timed(page("<title>An ordinary article title</title>", nest(125, "<h1><div>", "</div></h1>", inner)));
      expect(article.textContent).toContain("Provenance");
    }
  }, 120_000);

  it("深い所の template の中の style / script でも、時間が深さで伸びない", () => {
    const big = "a, ".repeat(700 * 1024);
    for (const inner of [`<template><style>${big}</style></template>`, `<template><script>${big}</script></template>`]) {
      const article = timed(page("<title>T</title>", nest(250, "<div>", "</div>", `${inner}${para}`)));
      expect(article.textContent).toContain("Provenance");
    }
  }, 120_000);

  it("残す JSON-LD の文字は、深い所にあれば上限に数える", () => {
    const script = `<script type="application/ld+json">${"a ".repeat(512 * 1024)}</script>`;
    expect(() => timed(page("<title>T</title>", nest(248, "<h1>", "</h1>", script)))).toThrow(
      expect.objectContaining({ status: 422, message: expect.stringContaining("too large or too deeply") }),
    );
  });

  it("JSON-LD の題はこれまでどおり使い、template と script の中身は本文の文字に混ぜない", () => {
    const jsonLd = JSON.stringify({ "@context": "https://schema.org", "@type": "Article", headline: "Headline from JSON-LD" });
    const article = timed(
      page(
        `<title>Page title of the site</title><script type="application/ld+json">${jsonLd}</script>`,
        `<p>before<script>var hidden = 1;</script><template><p>template only</p></template><style>.x{}</style>after</p>`,
      ),
    );
    expect(article.title).toBe("Headline from JSON-LD");
    expect(article.content).toContain("beforeafter");
    expect(article.textContent).not.toMatch(/hidden|template only|\.x\{\}/);
  });

  it("&nbsp; と全角空白だけの字下げは詰めない", () => {
    const indent = "<span>&nbsp;&nbsp;&nbsp;&nbsp;</span><span>　　</span>";
    const article = timed(page("<title>T</title>", `<div><code><span>def</span><br>${indent}<span>return</span></code></div>`));
    // 抽出の出力では、&nbsp; は数値参照で書き出される
    expect(article.content).toContain("<span>&#160;&#160;&#160;&#160;</span><span>　　</span>");
  });
});

describe("extractReaderFromHtml（抽出の中の失敗）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("読めない形のページは 422 にして、記録には例外の型の名前だけを残す", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const para = `<p>secret-marker ${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
    for (const html of [`</body></html>${"<div>".repeat(5)}${para}${para}${"</div>".repeat(5)}`, "<!-- <base > -->"]) {
      expect(() => extractReaderFromHtml(html, "https://broken.example.com/a")).toThrow(
        expect.objectContaining({ status: 422, message: "Reader Mode could not read this page" }),
      );
    }
    expect(warn).toHaveBeenCalledTimes(2);
    for (const call of warn.mock.calls) {
      expect(call).toHaveLength(1);
      expect(call[0]).toMatch(/^\[url-reader\] extraction failed: [A-Za-z]+$/);
    }
  });
});

describe("前処理の時間は入力の長さに比例する", () => {
  it("閉じない <head / <html が並ぶ入力", () => {
    for (const unit of ["<head", "<html"]) {
      const html = unit.repeat(100_000);
      const started = performance.now();
      try {
        extractReaderFromHtml(html, "https://example.com/a");
      } catch {
        // 本文が取れないことは問わない
      }
      expect(performance.now() - started, unit).toBeLessThan(5000);
    }
  }, 120_000);

  it("属性のある <head> と <html> の直後には、これまでどおり <base> が入る", () => {
    const body = `<article><p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p><p><a href="next">next</a></p></article>`;
    for (const html of [
      `<html lang="en"><head data-x="1"><title>T</title></head><body>${body}</body></html>`,
      `<html lang="en"><body>${body}</body></html>`,
    ]) {
      expect(extractReaderFromHtml(html, "https://example.com/dir/a").content).toContain("https://example.com/dir/next");
    }
  });

  it("中身の無い画像の名前が並ぶ長い値", () => {
    const value = `${"blank.gif?".repeat(20_000)}\nx`;
    const started = performance.now();
    sanitizeReaderHtml(`<img src="${value}">`, "https://example.com/a");
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("図（foreignObject）の中の style と data 画像は、抽出を通しても残る", () => {
  it("サーバーの出力に残っている（画面側の清め直しに渡る）", () => {
    const para = `<p>${"Provenance is the substance of how knowledge is built up over time. ".repeat(12)}</p>`;
    // 内側の div は抽出の整理で段落になる。位置を決めている外側の style が残ることを固定する
    const svg = `<svg viewBox="0 0 10 10"><foreignObject width="10" height="10"><div style="display: flex; padding-top: 3px"><div><div>label<br>two</div></div></div></foreignObject></svg>`;
    const data = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><rect width='1' height='1'/></svg>";
    const html = `<!doctype html><html><head><title>T</title></head><body><article><h1>H</h1>${para}${para}<figure>${svg}<img src="${data.replace(/</g, "&lt;")}" width="40" height="40"></figure>${para}</article></body></html>`;
    const { content } = extractReaderFromHtml(html, "https://example.com/a");
    expect(content).toContain("display: flex; padding-top: 3px");
    const { document: doc } = parseHTML(`<!doctype html><html><body>${content}</body></html>`);
    expect(doc.querySelector("img")?.getAttribute("src")).toBe(data);
  });
});

describe("sanitizeReaderHtml", () => {
  it("<script> を除去する", () => {
    const out = sanitizeReaderHtml("<p>ok</p><script>alert(1)</script>");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("alert(1)");
  });

  it("on* イベント属性を除去する", () => {
    const out = sanitizeReaderHtml('<a href="x" onclick="alert(1)">link</a>');
    expect(out).not.toContain("onclick");
  });

  it("javascript: URL を # に置換する", () => {
    const out = sanitizeReaderHtml('<a href="javascript:alert(1)">link</a>');
    expect(out).toContain('href="#"');
    expect(out).not.toContain("javascript:");
  });

  it("通常のテキスト・段落構造は保持する", () => {
    const out = sanitizeReaderHtml("<h2>Heading</h2><p>Body paragraph.</p>");
    expect(out).toContain("<h2>Heading</h2>");
    expect(out).toContain("<p>Body paragraph.</p>");
  });

  it("<iframe> / <object> / <embed> / <link> も除去する", () => {
    const out = sanitizeReaderHtml(
      '<iframe src="x"></iframe><object data="y"></object><embed src="z"><link rel="stylesheet" href="w">',
    );
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("<object");
    expect(out).not.toContain("<embed");
    expect(out).not.toContain("<link");
  });

  it("閉じタグの無い <iframe> / <object> も除去する（文字列置換だけだと素通りする形）", () => {
    const out = sanitizeReaderHtml(
      '<p>keep</p><iframe src="https://track.example.net/i.html">' +
        '<object data="https://track.example.net/o.svg">',
    );
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("<object");
    expect(out).not.toContain("track.example.net");
    expect(out).toContain("<p>keep</p>");
  });

  it("`</script >`（閉じタグに空白）でも script を除去する", () => {
    const out = sanitizeReaderHtml("<p>ok</p><script>alert(1)</script ><p>after</p>");
    expect(out).not.toContain("alert(1)");
    expect(out).not.toContain("<script");
    expect(out).toContain("<p>after</p>");
  });

  it("入れ子で分断した `<scr<script>ipt>` から script が復活しない", () => {
    const out = sanitizeReaderHtml("<p>x</p><scr<script>ipt>alert(1)</scr</script>ipt>");
    // 再パースしても script 要素が存在しない（`scr<script` という無害なタグ名になる）
    const { document: doc } = parseHTML(`<body>${out}</body>`);
    expect(doc.querySelectorAll("script").length).toBe(0);
  });

  it("属性値に onclick を含む入れ子でも on* 属性が残らない", () => {
    const out = sanitizeReaderHtml(
      '<a title=" onclick=alert(1)" onclick="alert(2)" onmouseover=alert(3)>t</a>',
    );
    // 属性値の中の文字列は残ってよい。on* 属性として存在しないことを DOM で確かめる
    const { document: doc } = parseHTML(`<body>${out}</body>`);
    const a = doc.querySelector("a")!;
    expect(a.getAttributeNames().filter((n: string) => /^on/i.test(n))).toEqual([]);
  });

  it("大文字・空白混じりの javascript: / vbscript: / data: を無害化する", () => {
    const out = sanitizeReaderHtml(
      '<a href="JaVaScRiPt:alert(1)">a</a><a href=" java\tscript:alert(2)">b</a>' +
        '<a href="VBScript:x">c</a><a href="data:text/html,<b>x</b>">d</a>',
    );
    expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/vbscript:/i);
    expect(out).not.toMatch(/data:/i);
  });
});

// 本文画像の扱い。WebView が本文の <img> をそのまま読むと、その都度そのホストの
// Cookie / Referer / 実 UA が乗った外部リクエストになる。ここで潰すのはその識別性と
// 明らかな計測ピクセルであって、リクエスト自体や送信元 IP ではない。
describe("sanitizeReaderHtml（サーバーと画面で読み方が違う要素）", () => {
  // サーバーと画面で読み方が分かれうる要素は、中身ごと落とす
  const wrapped = (wrapper: string) => `<p>before</p><${wrapper}><b>x</b></${wrapper}><p>after</p>`;

  for (const wrapper of ["noembed", "noframes", "plaintext"]) {
    it(`<${wrapper}> を中身ごと除去する`, () => {
      const out = sanitizeReaderHtml(wrapped(wrapper));
      expect(out).not.toContain(wrapper);
      expect(out).not.toContain("<b>x</b>");
      expect(out).toContain("before");
      expect(out).toContain("after");
    });
  }

  it("コメントを除去する", () => {
    const out = sanitizeReaderHtml(`<p>a</p><div><!-- note --><span>c</span></div>`);
    expect(out).not.toContain("<!--");
    expect(out).not.toContain("note");
    expect(out).toContain("<p>a</p>");
    expect(out).toContain("<span>c</span>");
  });

  it("入力欄・枠の要素を除去する", () => {
    const out = sanitizeReaderHtml(
      `<p>keep</p><textarea>t</textarea><select><option>o</option></select><input value="v"><button>b</button>` +
        `<frameset><frame src="https://attacker.example/"></frameset><applet code="x"></applet>`,
    );
    expect(out).toContain("keep");
    for (const tag of ["textarea", "select", "input", "button", "frame", "applet"]) {
      expect(out).not.toContain(`<${tag}`);
    }
  });

  it("深い入れ子の記事でも落ちない", () => {
    const nest = (depth: number) => `${"<div>".repeat(depth)}<!-- c -->deep${"</div>".repeat(depth)}`;
    const out = sanitizeReaderHtml(nest(250));
    expect(out).toContain("deep");
    expect(out).not.toContain("<!--");
    // 抽出の出力より深い入力は、読み込まずに空を返す（清めていない HTML を返さない）
    expect(sanitizeReaderHtml(nest(3000))).toBe("");
    expect(extractLeadImage(`${"<div>".repeat(3000)}<img src="https://example.com/a.png">`, "https://example.com/")).toBeNull();
  });
});

describe("sanitizeReaderHtml（本文メディア）", () => {
  const base = "https://example.com/article";
  const proxied = (u: string) => `/api/url/image-proxy?url=${encodeURIComponent(u)}`;

  it("https の img src を image-proxy 経由に書き換える", () => {
    const out = sanitizeReaderHtml('<img src="https://cdn.example.com/photo.jpg">', base);
    expect(out).toContain(`src="${proxied("https://cdn.example.com/photo.jpg")}"`);
    expect(out).not.toContain('src="https://cdn.example.com/photo.jpg"');
  });

  it("相対 src は baseUrl で絶対化してから書き換える", () => {
    const out = sanitizeReaderHtml('<img src="/hero.jpg">', base);
    expect(out).toContain(`src="${proxied("https://example.com/hero.jpg")}"`);
  });

  it("生き残った img に referrerpolicy=no-referrer と loading=lazy を付ける", () => {
    const out = sanitizeReaderHtml('<img src="https://cdn.example.com/photo.jpg">', base);
    expect(out).toContain('referrerpolicy="no-referrer"');
    expect(out).toContain('loading="lazy"');
  });

  it("width=1 / height=1 / width=0 の計測ピクセルを本文から削除する", () => {
    const out = sanitizeReaderHtml(
      '<p>a</p><img src="https://t.example.net/track.gif" width="1" height="1">' +
        '<img src="https://t.example.net/beacon.png" height="1">' +
        '<img src="https://t.example.net/zero.png" width="0" height="0">',
      base,
    );
    expect(out).not.toContain("track.gif");
    expect(out).not.toContain("beacon.png");
    expect(out).not.toContain("zero.png");
    expect(out).toContain("<p>a</p>");
  });

  it("spacer.gif / blank.png 等の汎用空画像を本文から削除する", () => {
    const out = sanitizeReaderHtml(
      '<img src="https://cdn.example.com/img/spacer.gif">' +
        '<img src="https://cdn.example.com/img/blank.png">' +
        '<img src="https://cdn.example.com/img/pixel.gif?id=42">' +
        '<img src="https://cdn.example.com/img/real.jpg">',
      base,
    );
    expect(out).not.toContain("spacer.gif");
    expect(out).not.toContain("blank.png");
    expect(out).not.toContain("pixel.gif");
    expect(out).toContain(proxied("https://cdn.example.com/img/real.jpg"));
  });

  it("srcset / sizes を削除する（ブラウザは srcset を src より優先するため）", () => {
    const out = sanitizeReaderHtml(
      '<img src="https://cdn.example.com/a.jpg" ' +
        'srcset="https://cdn.example.com/a.jpg 1x, https://cdn.example.com/a@2x.jpg 2x" sizes="100vw">',
      base,
    );
    expect(out).not.toContain("srcset");
    expect(out).not.toContain("sizes");
    expect(out).not.toContain("a@2x.jpg");
    expect(out).toContain(proxied("https://cdn.example.com/a.jpg"));
  });

  it("src が無く srcset だけの img は先頭候補を src に昇格させる", () => {
    const out = sanitizeReaderHtml(
      '<img srcset="https://cdn.example.com/w400.jpg 400w, https://cdn.example.com/w800.jpg 800w">',
      base,
    );
    expect(out).toContain(proxied("https://cdn.example.com/w400.jpg"));
    expect(out).not.toContain("srcset");
  });

  it("URL にカンマを含む srcset（imgix / Cloudinary 系）でも先頭候補を切り出せる", () => {
    const wide = "https://cdn.example.com/t_w_400,h_300,c_fill/photo.jpg";
    const out = sanitizeReaderHtml(
      `<img srcset="${wide} 400w, https://cdn.example.com/t_w_800,h_600,c_fill/photo.jpg 800w">`,
      base,
    );
    expect(out).toContain(proxied(wide));
  });

  it("<picture> の <source> を削除して <img> をフォールバックに残す", () => {
    const out = sanitizeReaderHtml(
      '<picture><source srcset="https://cdn.example.com/b.webp" type="image/webp">' +
        '<img src="https://cdn.example.com/b.jpg"></picture>',
      base,
    );
    expect(out).not.toContain("<source");
    expect(out).not.toContain("b.webp");
    expect(out).toContain(proxied("https://cdn.example.com/b.jpg"));
  });

  it("plain http の img は削除する（image-proxy を LAN 到達の踏み台にさせない）", () => {
    const out = sanitizeReaderHtml(
      '<p>keep</p><img src="http://192.168.1.1/admin?action=reboot">' +
        '<img src="http://cdn.example.com/legacy.jpg">',
      base,
    );
    expect(out).not.toContain("192.168.1.1");
    expect(out).not.toContain("legacy.jpg");
    expect(out).not.toContain("image-proxy");
    expect(out).toContain("<p>keep</p>");
  });

  it("data: URI のインライン画像はプロキシせずそのまま残す", () => {
    const out = sanitizeReaderHtml('<img src="data:image/gif;base64,R0lGODlh">', base);
    expect(out).toContain('src="data:image/gif;base64,R0lGODlh"');
    expect(out).not.toContain("image-proxy");
  });

  it("lazy-load の data-src を src に昇格させる（placeholder より実体を優先）", () => {
    const out = sanitizeReaderHtml(
      '<img src="https://cdn.example.com/img/spacer.gif" data-src="https://cdn.example.com/real.jpg">',
      base,
    );
    expect(out).toContain(proxied("https://cdn.example.com/real.jpg"));
    expect(out).not.toContain("spacer.gif");
  });

  it("src を持たない img は削除する（JS が走らないので永久に空のまま）", () => {
    const out = sanitizeReaderHtml('<p>text</p><img alt="nothing">', base);
    expect(out).not.toContain("<img");
    expect(out).toContain("<p>text</p>");
  });

  it("<video> / <audio> を削除する（poster が img-src の計測経路になるため）", () => {
    const out = sanitizeReaderHtml(
      '<p>body</p><video poster="https://tracker.example.net/p.jpg" src="https://cdn.example.com/v.mp4"></video>' +
        '<audio src="https://cdn.example.com/a.mp3"></audio>',
      base,
    );
    expect(out).not.toContain("<video");
    expect(out).not.toContain("<audio");
    expect(out).not.toContain("tracker.example.net");
    expect(out).toContain("<p>body</p>");
  });

  it("baseUrl 無しでも絶対 URL の img は書き換わり、相対 URL は落ちる", () => {
    const out = sanitizeReaderHtml('<img src="https://cdn.example.com/x.jpg"><img src="/rel.jpg">');
    expect(out).toContain(proxied("https://cdn.example.com/x.jpg"));
    expect(out).not.toContain("rel.jpg");
  });

  it("linkedom の往復で見出し・段落・日本語テキストが壊れない", () => {
    const out = sanitizeReaderHtml(
      "<h2>見出し</h2><p>本文の段落です。&amp; 記号も含む。</p><ul><li>項目</li></ul>",
      base,
    );
    expect(out).toContain("<h2>見出し</h2>");
    expect(out).toContain("本文の段落です。");
    expect(out).toContain("&amp; 記号も含む。");
    expect(out).toContain("<li>項目</li>");
  });

  it("<track> / <meta> を削除する（孤児 track と http-equiv=refresh を残さない）", () => {
    const out = sanitizeReaderHtml(
      '<p>body</p><track src="https://track.example.net/t.vtt" kind="captions">' +
        '<meta http-equiv="refresh" content="0;url=https://track.example.net/r">',
      base,
    );
    expect(out).not.toContain("<track");
    expect(out).not.toContain("<meta");
    expect(out).not.toContain("track.example.net");
    expect(out).toContain("<p>body</p>");
  });

  it("extractReaderFromHtml 経由でも本文画像がプロキシ経由になる", () => {
    const html = ARTICLE_HTML.replace(
      "<h1>How Provenance Shapes Knowledge</h1>",
      '<h1>How Provenance Shapes Knowledge</h1><img src="https://cdn.example.com/hero.jpg" alt="hero">' +
        '<img src="https://t.example.net/px.gif" width="1" height="1">',
    );
    const article = extractReaderFromHtml(html, "https://example.com/article");
    expect(article.content).toContain(proxied("https://cdn.example.com/hero.jpg"));
    expect(article.content).not.toContain("px.gif");
    // leadImage は sanitize 前の生 content から取るので元の URL のまま
    expect(article.leadImage).toBe("https://cdn.example.com/hero.jpg");
  });
});

// インライン SVG の外部参照。Readability は svg サブツリーをほぼ素通しする
// （_cleanStyles が svg で早期 return するので style 属性も残る）ため、
// <img> だけを見ていた頃はここが丸ごと抜け道になっていた。
describe("sanitizeReaderHtml（インライン SVG）", () => {
  const base = "https://example.com/article";
  const proxied = (u: string) => `/api/url/image-proxy?url=${encodeURIComponent(u)}`;

  it("SVG <image href> を image-proxy 経由に書き換える（src ではなく href に書く）", () => {
    const out = sanitizeReaderHtml(
      '<svg width="600" height="300"><image href="https://cdn.example.com/figure.png" width="600" height="300"/></svg>',
      base,
    );
    expect(out).toContain(`href="${proxied("https://cdn.example.com/figure.png")}"`);
    expect(out).not.toContain('href="https://cdn.example.com/figure.png"');
    expect(out).toContain("<svg");
  });

  it("SVG <image xlink:href>（SVG 1.1 形式）も書き換える", () => {
    const out = sanitizeReaderHtml(
      '<svg width="600" height="300"><image xlink:href="https://cdn.example.com/legacy.png" width="600" height="300"/></svg>',
      base,
    );
    expect(out).toContain(`href="${proxied("https://cdn.example.com/legacy.png")}"`);
    expect(out).not.toContain("xlink:href");
  });

  it("href と xlink:href が両方あるとき xlink 側を残さない（古い実装の迂回を塞ぐ）", () => {
    const out = sanitizeReaderHtml(
      '<svg width="600" height="300"><image href="https://cdn.example.com/ok.png" ' +
        'xlink:href="https://track.example.net/legacy.png" width="600" height="300"/></svg>',
      base,
    );
    expect(out).toContain(`href="${proxied("https://cdn.example.com/ok.png")}"`);
    expect(out).not.toContain("track.example.net");
  });

  it("SVG <image> にも計測ピクセル判定と https 限定を適用する", () => {
    const out = sanitizeReaderHtml(
      '<p>keep</p><svg><image href="https://track.example.net/px.png" width="1" height="1"/></svg>' +
        '<svg><image href="https://cdn.example.com/img/spacer.gif" width="600" height="300"/></svg>' +
        '<svg><image href="http://192.168.1.1/admin" width="600" height="300"/></svg>',
      base,
    );
    expect(out).not.toContain("px.png");
    expect(out).not.toContain("spacer.gif");
    expect(out).not.toContain("192.168.1.1");
    expect(out).not.toContain("<image");
    expect(out).toContain("<p>keep</p>");
  });

  it("SVG <image> の相対 href は baseUrl で絶対化し、data: はそのまま残す", () => {
    const out = sanitizeReaderHtml(
      '<svg><image href="/figure.png" width="600" height="300"/></svg>' +
        '<svg><image href="data:image/gif;base64,R0lGODlh" width="600" height="300"/></svg>',
      base,
    );
    expect(out).toContain(`href="${proxied("https://example.com/figure.png")}"`);
    expect(out).toContain('href="data:image/gif;base64,R0lGODlh"');
  });

  it("<use> / <feImage> の外部参照は属性ごと落とし、同一文書内の #id 参照は残す", () => {
    const out = sanitizeReaderHtml(
      '<svg><use href="https://track.example.net/sprite.svg#i"/>' +
        '<use xlink:href="https://track.example.net/old.svg#i"/>' +
        '<filter id="f"><feImage href="https://track.example.net/fe.png"/></filter>' +
        '<use href="#local"/></svg>',
      base,
    );
    expect(out).not.toContain("track.example.net");
    expect(out).toContain('href="#local"');
  });

  it("svg 内の url(...) 属性は外部参照だけ落とす（Readability は svg の style を消さない）", () => {
    const out = sanitizeReaderHtml(
      '<svg><rect style="fill:url(https://track.example.net/paint.svg#p)" mask="url(https://track.example.net/m.svg#m)" fill="url(#local)"/>' +
        '<foreignObject><div style="background-image:url(https://track.example.net/bg.png)">x</div></foreignObject></svg>',
      base,
    );
    expect(out).not.toContain("track.example.net");
    expect(out).toContain('fill="url(#local)"');
  });

  // image-set() / image() は引数をベア文字列で書けるので、`url(` だけを見ていると
  // 素通りする。svg の中は Readability の _cleanStyles が早期 return するため
  // style 属性が生き残り、foreignObject 配下なら実際に描画されて取得が走る。
  it("svg 内の image-set() / image() のベア文字列も落とす", () => {
    const out = sanitizeReaderHtml(
      "<svg><foreignObject>" +
        '<span style="background-image:image-set(&quot;https://track.example.net/a.png&quot; 1x)">a</span>' +
        '<span style="background-image:-webkit-image-set(&quot;https://track.example.net/b.png&quot; 2x)">b</span>' +
        '<span style="background-image:image(&quot;https://track.example.net/c.png&quot;)">c</span>' +
        "</foreignObject></svg>",
      base,
    );
    expect(out).not.toContain("track.example.net");
  });

  // svg の外は Readability の _cleanStyles が style / background を落とすが、
  // それは実装依存なので sanitizeReaderHtml 単体でも落ちることを固定しておく。
  it("svg の外でも style の外部 url(...) と background 属性を落とす", () => {
    const out = sanitizeReaderHtml(
      '<div style="background-image:url(https://track.example.net/bg.png)">styled</div>' +
        '<table background="https://track.example.net/tb.png"><tr><td>cell</td></tr></table>',
      base,
    );
    expect(out).not.toContain("track.example.net");
    expect(out).toContain("styled");
    expect(out).toContain("<td>cell</td>");
  });

  it("svg 内の <a href> はクリック起点なので残す（本文の HTML リンクと同じ扱い）", () => {
    const out = sanitizeReaderHtml(
      '<svg><a href="https://example.org/source"><rect width="10" height="10"/></a></svg>',
      base,
    );
    expect(out).toContain('href="https://example.org/source"');
  });

  it("svg の外の <image> は src を見る（HTML パーサが <img> に読み替えるため）", () => {
    const out = sanitizeReaderHtml('<image src="https://cdn.example.com/legacy-spelling.png">', base);
    expect(out).toContain(`src="${proxied("https://cdn.example.com/legacy-spelling.png")}"`);
    expect(out).not.toContain('src="https://cdn.example.com/legacy-spelling.png"');
  });

  it("foreignObject の中の HTML <img> は従来どおり src をプロキシ経由にする", () => {
    const out = sanitizeReaderHtml(
      '<svg><foreignObject><img src="https://cdn.example.com/inner.png"></foreignObject></svg>',
      base,
    );
    expect(out).toContain(`src="${proxied("https://cdn.example.com/inner.png")}"`);
  });

  it("外部参照を持たないインライン SVG（アイコン・図版）はそのまま残る", () => {
    const out = sanitizeReaderHtml(
      '<svg viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="#333"/></svg>',
      base,
    );
    expect(out).toContain('d="M0 0h10v10z"');
    expect(out).toContain('fill="#333"');
  });

  // 再現ケースそのもの: 実物の extractReaderFromHtml() を通して、記事本文に紛れた
  // <svg><image href="https://track…"> が Readability + sanitize を素通りしないことを固定する。
  it("記事全体を通しても SVG <image> の外部 URL は content に残らない", () => {
    const html = ARTICLE_HTML.replace(
      "<h1>How Provenance Shapes Knowledge</h1>",
      "<h1>How Provenance Shapes Knowledge</h1>" +
        '<svg width="600" height="300"><image href="https://track.example.com/s.png" width="600" height="300"/></svg>',
    );
    const article = extractReaderFromHtml(html, "https://example.com/article");
    expect(article.content).not.toContain("https://track.example.com/s.png");
    expect(article.content).toContain(proxied("https://track.example.com/s.png"));
    // 本文テキストは壊れていない
    expect(article.textContent).toContain("Provenance is not metadata");
  });
});

describe("extractLeadImage", () => {
  const base = "https://example.com/article";

  it("先頭の意味ある img を絶対 URL で返す", () => {
    const html = '<p>intro</p><img src="/hero.jpg" alt="hero"><p>body</p>';
    expect(extractLeadImage(html, base)).toBe("https://example.com/hero.jpg");
  });

  it("width=1 / height=1 の tracker pixel をスキップ", () => {
    const html =
      '<img src="https://t.example.net/pixel.gif" width="1" height="1">' +
      '<img src="https://cdn.example.com/photo.jpg">';
    expect(extractLeadImage(html, base)).toBe("https://cdn.example.com/photo.jpg");
  });

  it("data: URI をスキップ", () => {
    const html =
      '<img src="data:image/gif;base64,R0lGODlh">' +
      '<img src="https://cdn.example.com/photo.jpg">';
    expect(extractLeadImage(html, base)).toBe("https://cdn.example.com/photo.jpg");
  });

  it("blank.gif / spacer.gif / pixel.gif をスキップ", () => {
    const html =
      '<img src="/img/spacer.gif">' +
      '<img src="/img/blank.png">' +
      '<img src="/img/real.jpg">';
    expect(extractLeadImage(html, base)).toBe("https://example.com/img/real.jpg");
  });

  it("data-src / data-original の lazy-load 形式も拾う", () => {
    const html = '<img data-src="/lazy.jpg" alt="lazy">';
    expect(extractLeadImage(html, base)).toBe("https://example.com/lazy.jpg");
  });

  it("img が無ければ null", () => {
    expect(extractLeadImage("<p>no images here</p>", base)).toBeNull();
  });

  it("不正な src（javascript: 等）はスキップ", () => {
    const html =
      '<img src="javascript:alert(1)">' + '<img src="https://cdn.example.com/photo.jpg">';
    expect(extractLeadImage(html, base)).toBe("https://cdn.example.com/photo.jpg");
  });
});

describe("reader cache (LRU)", () => {
  beforeEach(() => {
    clearReaderCache();
  });

  it("set / get が動く", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/x");
    setCachedReaderArticle("https://example.com/x", article);
    const cached = getCachedReaderArticle("https://example.com/x");
    expect(cached?.title).toBe(article.title);
  });

  it("未登録 URL は null を返す", () => {
    expect(getCachedReaderArticle("https://example.com/missing")).toBeNull();
  });

  it("LRU で 256 件超過時に古いものから捨てる", () => {
    const article = extractReaderFromHtml(ARTICLE_HTML, "https://example.com/seed");
    // 256 件埋める
    for (let i = 0; i < 256; i++) {
      setCachedReaderArticle(`https://example.com/p${i}`, article);
    }
    // 257 件目を追加
    setCachedReaderArticle("https://example.com/new", article);
    // 最古 (p0) は捨てられている
    expect(getCachedReaderArticle("https://example.com/p0")).toBeNull();
    // 新しいものは残っている
    expect(getCachedReaderArticle("https://example.com/new")).not.toBeNull();
  });
});

describe("fetchAsReaderArticle の宛先検査（メタデータ宛・リダイレクト）", () => {
  // 実際の DNS に出ないよう、名前解決は公開アドレスに固定する
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  it("公開ホストからメタデータ宛への 302 は、その GET を送らずに 403", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } }));
    await expect(fetchAsReaderArticle("https://public.example.com/a")).rejects.toMatchObject({ status: 403 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("名前を引けない宛先は、禁止（403）ではなく取得の失敗（500）", async () => {
    setHostResolverForTest(async () => []);
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(fetchAsReaderArticle("https://nowhere.example.com/a")).rejects.toMatchObject({
      status: 500,
      message: "This host could not be found",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("メタデータ宛の直接指定は fetch せずに 403", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(fetchAsReaderArticle("http://169.254.169.254/")).rejects.toMatchObject({ status: 403 });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("sanitizeReaderHtml: SVG アニメーション・style・name（監査 #32 #96 #54 #38）", () => {
  it("<animate> / <set> / <animateTransform> / <mpath> を落とす（href を javascript: に書き換える手口）", () => {
    const out = sanitizeReaderHtml(
      `<svg><a><animate attributeName="href" values="javascript:alert(1)" begin="0s" fill="freeze"/><set attributeName="href" to="javascript:alert(2)"/><animateTransform attributeName="transform"/><rect width="9" height="9"/></a></svg>`,
    );
    expect(out).not.toMatch(/animate|<set|javascript:/i);
    expect(out).toContain("<rect");
  });

  it("SVG の <a> の xlink:href / href の javascript: は無害化される", () => {
    const out = sanitizeReaderHtml(
      `<svg><a xlink:href="javascript:alert(1)"><text>x</text></a><a href=" JaVa\tScript:alert(2)"><text>y</text></a></svg>`,
    );
    expect(out).not.toMatch(/javascript:/i);
  });

  it("画面を覆う style / CSS エスケープの url( / @import / expression を属性ごと落とす", () => {
    for (const style of [
      "position:fixed;inset:0",
      "z-index:9999",
      "background-image:u\\72l(https://t.example/x.png)",
      "background:url(https://t.example/x.png)",
      "width:expression(alert(1))",
      "@import 'https://t.example/a.css'",
    ]) {
      const out = sanitizeReaderHtml(`<svg style="${style}"><rect width="1" height="1"/></svg>`);
      expect(out, style).not.toContain("style=");
    }
  });

  it("害のない style は残す", () => {
    const out = sanitizeReaderHtml(`<svg style="width:100px"><rect width="1" height="1"/></svg>`);
    expect(out).toContain("style=");
  });

  it("fill=u\\72l(...) のような presentation 属性のエスケープも落とす", () => {
    const out = sanitizeReaderHtml(`<svg><rect fill="u\\72l(https://t.example/x)" width="1" height="1"/></svg>`);
    expect(out).not.toContain("t.example");
  });

  it("a の name は、id が無いときだけ id に移す（ページ内リンクが効き続ける）", () => {
    const out = sanitizeReaderHtml('<p><a href="#fn1">see</a></p><p><a name="fn1">1</a> <a name="k" id="own">2</a> <a name="__TAURI__">3</a> <a name="process">4</a></p>');
    expect(out).not.toContain("name=");
    expect(out).toContain('id="fn1"');
    expect(out).toContain('id="own"');
    expect(out).not.toContain('id="k"');
    expect(out).not.toContain("__TAURI__");
    expect(out).not.toContain('id="process"');
    // a 以外の name は移さない
    expect(sanitizeReaderHtml('<img name="x" src="https://e.example/a.png">')).not.toContain('id="x"');
  });

  it("a の href は相対・# 始まり・http・https・mailto だけ残し、他のスキームは href を落とす（文字は残す）", () => {
    const out = sanitizeReaderHtml(
      '<a href="smb://host/share">s</a><a href="file:///etc/passwd">f</a><a href="ms-msdt:/id x">m</a>' +
        '<a href=" SMB://h/x">S</a><a href="https://e.example/">h</a><a href="http://e.example/">h2</a>' +
        '<a href="mailto:a@e.example">mail</a><a href="#top">t</a><a href="/path/x">r</a><a href="x.html">r2</a>',
    );
    expect(out).not.toMatch(/smb:|file:|ms-msdt:/i);
    for (const text of [">s<", ">f<", ">m<", ">S<"]) expect(out).toContain(text);
    for (const keep of ['href="https://e.example/"', 'href="http://e.example/"', 'href="mailto:a@e.example"', 'href="#top"', 'href="/path/x"', 'href="x.html"']) {
      expect(out).toContain(keep);
    }
  });

  it("name 属性を落とし、id は残す", () => {
    const out = sanitizeReaderHtml(`<p><img name="x" id="__TAURI_INTERNALS__" src="data:image/png;base64,AAAA"><a id="fn1" name="fn1">1</a></p>`);
    expect(out).not.toContain("name=");
    expect(out).toContain('id="fn1"');
    // id でも名前付きプロパティになるので、isTauri() を騙す名前は落とす
    expect(out).not.toContain("__TAURI_INTERNALS__");
    expect(sanitizeReaderHtml('<a id="__TAURI__">t</a><a id="process">u</a>')).not.toMatch(/id=/);
    // window に元からある名前（location・History など）は上書きにならないので、見出しのアンカーとして残す
    const kept = sanitizeReaderHtml('<h2 id="location">a</h2><h2 id="History">b</h2>');
    expect(kept).toContain('id="location"');
    expect(kept).toContain('id="History"');
  });
});

describe("extractReaderFromHtml（抽出が伸びる長い属性と、細かい節）", () => {
  const para = "<p>" + "これは本文の文章です、読点もあります。".repeat(20) + "</p>";
  const page = (x: string) => `<html><head><title>t</title></head><body><article>${para.repeat(5)}${x}</article></body></html>`;
  const img = (extra: string) => `<p><img src="https://e.com/a.png" ${extra}></p>`;
  const jpg = ".jpg".repeat(40_000);
  // 遅延読み込みの調べは、src の無い画像で走る
  const lazy = (extra: string) => `<p><img ${extra}></p>`;

  it.each([
    ["srcset", img(`srcset="${"a".repeat(80_000)} b"`)],
    ["picture の source の srcset", `<picture><source srcset="${"a".repeat(80_000)} b"><img src="https://e.com/a.png"></picture>`],
    ["画像の data 属性", lazy(`data-x="${jpg} x"`)],
    ["画像の href", lazy(`href="${jpg} x"`)],
    ["style の長い空白", `<p style="a${" ".repeat(80_000)}b">x</p>`],
    ["上限内の srcset を大量に並べた形", img(`srcset="${"a".repeat(3900)} b"`).repeat(1000)],
    ["上限内の data 属性を大量に並べた形", lazy(`data-x="${".jpg".repeat(990)} x"`).repeat(1500)],
  ])("%s は落として、時間をかけずに読む", (_name, x) => {
    const started = process.cpuUsage();
    const article = extractReaderFromHtml(page(x), "https://example.com/a");
    const used = process.cpuUsage(started);
    expect(article.textContent).toContain("これは本文の文章です");
    expect((used.user + used.system) / 1e6).toBeLessThan(10);
  }, 60_000);

  it.each([
    ["属性が非常に多い要素", `<font ${Array.from({ length: 16_000 }, (_, i) => `a${i}`).join(" ")}>x</font>`],
    ["実体参照の連打", `<p>${"&gt".repeat(600_000)}</p>`],
    ["書き出すと実体参照になる記号の連打", `<div class="sidebar">${">".repeat(600_000)}</div>`],
  ])("%s は断る", (_name, x) => {
    expect(() => extractReaderFromHtml(page(x), "https://example.com/a")).toThrow(
      expect.objectContaining({ status: 422 }),
    );
  });

  it("長い data: の画像と SVG の長い d は残る", () => {
    const data = `data:image/png;base64,${"A".repeat(100_000)}`;
    const d = "M1 2 ".repeat(5000);
    const { content } = extractReaderFromHtml(
      page(`<p><img src="${data}"></p><figure><svg><path d="${d}"></path></svg></figure>`),
      "https://example.com/a",
    );
    expect(content).toContain(data);
    expect(content).toContain(d);
  });
});

describe("extractReaderFromHtml（抽出の中で伸びる形）", () => {
  const para = `<p>${"これは本文の文章です、読点もあります、長めの段落です。".repeat(10)}</p>`.repeat(6);
  const page = (body: string, head = "") =>
    `<!doctype html><html><head><title>T</title>${head}</head><body><article>${para}${body}</article></body></html>`;
  const read = (html: string) => extractReaderFromHtml(html, "https://example.com/a");
  const cpuSeconds = (run: () => unknown) => {
    const started = process.cpuUsage();
    run();
    const used = process.cpuUsage(started);
    return (used.user + used.system) / 1e6;
  };
  const refused = (html: string) =>
    expect(() => read(html)).toThrow(expect.objectContaining({ status: 422, message: expect.stringContaining("too large") }));

  it("子が 1 つの div の入れ子で、属性を子へ積み上げない", () => {
    const open = Array.from(
      { length: 30 },
      (_, i) => `<div ${Array.from({ length: 250 }, (_, k) => `d${i}x${k}`).join(" ")}>`,
    ).join("");
    expect(cpuSeconds(() => read(page(`${open}${para}${"</div>".repeat(30)}`)))).toBeLessThan(5);
  }, 60_000);

  it("長い base と多数の相対リンクは、URL を作る前に断る", () => {
    const head = `<base href="https://example.com/${"a/".repeat(2000)}">`;
    refused(page(`<p>${'<a href="x">y</a> '.repeat(5000)}</p>${para}`, head));
  });

  it("data: で始まる srcset でも、後ろの相対の候補を base の長さで数える", () => {
    const head = `<base href="https://example.com/${"a/".repeat(2000)}">`;
    const srcset = `data:,x 1x,${"b 1x,".repeat(790)}`;
    refused(page(`<p><img src="a.png" srcset="${srcset}"></p>`.repeat(8) + para, head));
  });

  it.each([
    ["カンマの後ろに空白", ", "],
    ["カンマの後ろに空白なし", ","],
  ])("URL にカンマがある絶対 URL の srcset は、候補を多く数えない（%s）", (_, separator) => {
    const url = (w: number) => `https://img.example.com/upload/c_fill,g_auto,w_${w},h_${w},q_auto,f_auto/a.jpg`;
    const srcset = [320, 480, 640, 768, 960, 1280, 1600, 1920].map((w) => `${url(w)} ${w}w`).join(separator);
    const images = `<p>これは本文の文章です、読点もあります。<img src="${url(640)}" srcset="${srcset}"></p>`.repeat(1600);
    const pageUrl = `https://blog.example.com/${"p".repeat(275)}`;
    expect(extractReaderFromHtml(page(images), pageUrl, { softMs: Infinity, hardMs: 0 }).content).toContain("a.jpg");
  }, 60_000);

  it("URL の解決の間は、要素ごとに時計を見る", () => {
    let calls = 0;
    const images = `<p>これは本文の文章です、読点もあります。<img src="a.png"></p>`.repeat(3000);
    const article = extractReaderFromHtml(page(images), "https://example.com/a", {
      softMs: 1,
      hardMs: Infinity,
      now: () => {
        calls += 1;
        return 0;
      },
    });
    expect(article.content).toContain("<img");
    expect(calls).toBeGreaterThan(3000);
  }, 60_000);

  it("短い段落が非常に多く並ぶページは断る", () => {
    refused(`<!doctype html><html><body><div class="content">${para}</div>${"<p>a.</p>".repeat(20_000)}</body></html>`);
  }, 60_000);

  it("属性の多い figure の入れ子は、時間をかけずに読む", () => {
    const attrs = Array.from({ length: 250 }, (_, i) => `d${i}=x.jpg`).join(" ");
    const x = `<figure ${attrs}>`.repeat(40) + `<p>${"<b>a</b>".repeat(10_000)}</p>` + "</figure>".repeat(40);
    expect(cpuSeconds(() => read(page(x + para)))).toBeLessThan(6);
  }, 60_000);

  it("本文が短い大きなページは、抽出のやり直しを 2 回までにする", () => {
    // 1 回目は class="sidebar" の中を外す。やり直しで拾う
    const html = (fill: number) =>
      `<!doctype html><html><body><p>first</p><div class="sidebar"><p>second part.</p></div>${"<div></div>".repeat(fill)}</body></html>`;
    // 内部の名前に頼るので、呼ばれることも確かめる
    const retries = vi.spyOn(Readability.prototype as unknown as { _removeFlag(flag: number): void }, "_removeFlag");
    try {
      expect(read(html(10)).textContent).toContain("second part");
      expect(retries.mock.calls.length).toBeGreaterThan(1);
      retries.mockClear();
      expect(read(html(40_000)).textContent).toContain("second part");
      expect(retries).toHaveBeenCalledTimes(2);
    } finally {
      retries.mockRestore();
    }
  }, 60_000);

  it("リンクと画像が非常に多いページは断る", () => {
    refused(page(`<p>${"<a href=x>y</a>".repeat(61_000)}</p>`));
  }, 60_000);

  it("遅延読み込みの長い data: 画像は残る", () => {
    const data = `data:image/png;base64,${"A".repeat(30_000)}`;
    expect(read(page(`<p><img class="lazyload" data-src="${data}"></p>${para}`)).content).toContain(data);
  });
});

describe("extractReaderFromHtml（base・子の一覧・兄弟の数え方）", () => {
  const para = `<p>${"これは本文の文章です、読点もあります、長めの段落です。".repeat(10)}</p>`.repeat(6);
  const page = (body: string, head = "") =>
    `<!doctype html><html><head><title>T</title>${head}</head><body><article>${para}${body}</article></body></html>`;
  const read = (html: string) => extractReaderFromHtml(html, "https://example.com/a");
  const refused = (html: string) =>
    expect(() => read(html)).toThrow(expect.objectContaining({ status: 422, message: expect.stringContaining("too large") }));
  const longBase = (length: number) => `<base href="https://example.com/${"a/".repeat(length / 2)}">`;

  it("<base> があるページの # だけのリンクは、base の長さを数える", () => {
    refused(page(`<p>${'<a href="#">y</a> '.repeat(5000)}</p>${para}`, longBase(4000)));
    const short = read(page('<p><a href="#x">y</a></p>', '<base href="https://example.com/b/">'));
    expect(short.content).toContain("https://example.com/b/#x");
  });

  it("長すぎる <base href> は使わず、ページの URL で解決する", () => {
    const { content } = read(page('<p><a href="x">y</a></p>', longBase(100_000)));
    expect(content).toContain('href="https://example.com/x"');
  });

  it("要素を消すかの判定で、子の一覧を読むたびに作り直さない", () => {
    const list = "<ul><li>item one</li><li>item two</li></ul>";
    const images = '<x><img src="a.png"><img src="b.png"><img src="c.png"><img src="d.png"></x>';
    const started = process.cpuUsage();
    const { textContent } = read(page(`<div>${"<x></x>".repeat(20_000)}${list}${images}</div>${para}`));
    const used = process.cpuUsage(started);
    expect(textContent).toContain("これは本文の文章です");
    // 作り直すと 20 秒を超える
    expect((used.user + used.system) / 1e6).toBeLessThan(8);
  }, 120_000);

  it("div の中のルビと <br> の多い本文は読める", () => {
    const line = `${"<ruby>漢<rt>かん</rt></ruby>".repeat(3)}これは小説の本文の一節で、長さは普通の段落くらいあります。<br>\n`;
    const { textContent } = read(`<!doctype html><html><body><div class="main_text">${line.repeat(3000)}</div></body></html>`);
    expect(textContent.length).toBeGreaterThan(100_000);
  }, 60_000);

  it("大きなページで sidebar の名前の枠に包まれた本文は欠けない", () => {
    const code = '<span class="k">const</span> <span class="n">a</span>\n'.repeat(16_000);
    const { textContent } = read(
      `<!doctype html><html><body><div class="top"><p>お知らせです。このサイトは移転しました。</p></div>` +
        `<div class="layout-with-sidebar"><article>${para}<pre><code>${code}</code></pre></article></div></body></html>`,
    );
    expect(textContent).toContain("これは本文の文章です");
  }, 60_000);
});

describe("extractReaderFromHtml（抽出の時間の上限）", () => {
  const url = "https://example.com/article";
  const tooSlow = expect.objectContaining({ status: 422, message: expect.stringContaining("takes too long") });
  const big = `<!doctype html><html><head><title>T</title></head><body><article>${"<p>これは本文の段落です、読点もあります。</p>".repeat(20_000)}</article></body></html>`;

  it("柔らかい上限を過ぎたら 422。上限に達しなければ本文は同じ", () => {
    let calls = 0;
    const late = () => (calls++ === 0 ? 0 : 1e9);
    expect(() => extractReaderFromHtml(ARTICLE_HTML, url, { now: late })).toThrow(tooSlow);
    const usual = extractReaderFromHtml(ARTICLE_HTML, url);
    expect(extractReaderFromHtml(ARTICLE_HTML, url, { now: () => 0 }).content).toBe(usual.content);
  });

  it("抽出の中の関数を呼ぶ途中でも、時計を確かめる", () => {
    const reader = vi.spyOn(Readability.prototype, "parse");
    try {
      let inside = false;
      reader.mockImplementation(function (this: unknown) {
        inside = true;
        const self = this as { _getNextNode(node: unknown): unknown; _doc: { documentElement: unknown } };
        for (let i = 0; i < 1000; i++) self._getNextNode(self._doc.documentElement);
        throw new Error("時計を確かめなかった");
      });
      expect(() => extractReaderFromHtml(ARTICLE_HTML, url, { now: () => (inside ? 1e9 : 0) })).toThrow(tooSlow);
    } finally {
      reader.mockRestore();
    }
  });

  it("硬い上限は土台が打ち切る。そのあと同じページが読める", () => {
    expect(() => extractReaderFromHtml(big, url, { softMs: Infinity, hardMs: 1 })).toThrow(tooSlow);
    expect(extractReaderFromHtml(big, url).textContent).toContain("これは本文の段落です");
  }, 60_000);

  it("上限つきで動かす口が無い土台でも読める", () => {
    const compute = host.compute;
    host.compute = undefined;
    try {
      expect(extractReaderFromHtml(ARTICLE_HTML, url, { hardMs: 1 }).textContent).toContain("Provenance");
    } finally {
      host.compute = compute;
    }
  });
});

describe("extractReaderFromHtml（遅延読み込み・長いホスト名・箇条書き）", () => {
  const sentence = "これは本文の文章です、読点もあります、長めの段落です。";
  const para = `<p>${sentence.repeat(10)}</p>`.repeat(6);
  const page = (body: string, head = "") =>
    `<!doctype html><html><head><title>T</title>${head}</head><body><article>${para}${body}</article></body></html>`;
  const read = (html: string) => extractReaderFromHtml(html, "https://example.com/a");
  /** 読めるか上限で断り、数秒で終わる（値を返すのは読めたとき） */
  const finishes = (html: string, label: string) => {
    const started = process.cpuUsage();
    let article: ReturnType<typeof read> | null = null;
    try {
      article = read(html);
    } catch (err) {
      expect((err as { status?: number }).status, label).toBe(422);
    }
    const used = process.cpuUsage(started);
    expect((used.user + used.system) / 1e6, label).toBeLessThan(5);
    return article;
  };

  it("srcset に写される遅延読み込みの長い値は、時間をかけない", () => {
    const value = `${"a".repeat(3980)}.jpg 1`;
    for (const unit of [
      `<p><img data-x="${value}"></p>`,
      `<p><img data-srcset="${value}"></p>`,
      `<figure data-x="${value}"><figcaption>図</figcaption></figure>`,
    ]) {
      finishes(page(unit.repeat(200) + para), unit.slice(0, 20));
    }
  }, 60_000);

  it("ふつうの遅延読み込みは残る", () => {
    const { content } = read(page('<p><img data-src="a.jpg"></p><p><img data-srcset="a.jpg 1x, b.jpg 2x"></p>' + para));
    expect(content).toContain(encodeURIComponent("https://example.com/a.jpg"));
    expect(content.match(/<img/g)).toHaveLength(2);
  });

  const hosts: Array<[string, (n: number) => string]> = [
    ["CJK", (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + (i % 20000))).join("")],
    ["符号化した CJK", (n) => "%E6%97%A5".repeat(Math.ceil(n / 9))],
    ["長い ASCII", (n) => "a".repeat(n)],
    ["xn--", (n) => "xn--".repeat(Math.ceil(n / 4))],
  ];
  const forms = ["https://", "HTTPS:\\\\", "//", "https:/", "https:", "\t\nht\ttps://"];

  it.each(hosts)("長いホスト名（%s）の URL は new URL に渡さない", (_, host) => {
    for (const n of [1000, 20_000, 200_000]) {
      for (const form of forms) {
        const u = `${form}${host(n)}/p.png`;
        const label = `${JSON.stringify(form)} ${n}`;
        finishes(page(`<p><a href="${u}">x</a></p>`), label);
        finishes(page(`<p><img src="${u}"></p>`), label);
        finishes(page(`<p><img srcset="${u} 1x, b.png 2x"></p>`), label);
        finishes(page(`<video poster="${u}"></video>`), label);
        finishes(page("", `<meta property="article:author" content="${u}">`), label);
        finishes(page("", `<meta property="og:image" content="${u}">`), label);
      }
    }
  }, 120_000);

  it.each(hosts)("長いホスト名（%s）の <base href> は、ページの URL に置き換える", (_, host) => {
    const links = '<a href="x">y</a> '.repeat(2000);
    for (const n of [1000, 20_000, 200_000]) {
      for (const form of forms) {
        const article = finishes(page(`<p>${links}</p>`, `<base href="${form}${host(n)}/">`), `${JSON.stringify(form)} ${n}`);
        expect(article?.content).toContain('href="https://example.com/x"');
      }
    }
  }, 120_000);

  it("ふつうの国際化ドメインと、長いパス・data: の URL は残る", () => {
    const long = `https://example.com/${"p".repeat(1000)}?sig=${"q".repeat(1000)}`;
    const { content } = read(page(`<p><a href="https://日本語.jp/パス">a</a> <a href="${long}">b</a></p>`));
    expect(content).toContain(new URL("https://日本語.jp/パス").href);
    expect(content).toContain("q".repeat(1000));
    expect(extractLeadImage(`<img src="https://${"a".repeat(1000)}/a.png">`, "https://example.com/")).toBeNull();
  });

  it("<br> 1 つで区切った長い行と、長い箇条書きは読める", () => {
    const line = `${sentence.repeat(4)}<br>\n`;
    expect(read(`<html><body><article>${line.repeat(7000)}</article></body></html>`).textContent.length).toBeGreaterThan(500_000);
    const list = `<html><body><article><h1>変更履歴</h1><ul>${"<li>不具合を直しました。</li>".repeat(11_000)}</ul></article></body></html>`;
    expect(read(list).textContent.length).toBeGreaterThan(100_000);
  }, 60_000);

  it.each(["elementor-widget-container", "scroll-box", "media-block"])("大きいページの %s に分かれた本文は欠けない", (name) => {
    const code = '<span class="k">const</span> <span class="n">a</span>\n'.repeat(800);
    const block = Array.from({ length: 10 }, () => `<p>${sentence.repeat(4)}</p>`).join("") + `<pre><code>${code}</code></pre>`;
    const { textContent } = read(
      `<html><body><div class="entry-content"><p>この記事は連載の一部です。</p>${`<div class="${name}">${block}</div>`.repeat(20)}</div></body></html>`,
    );
    expect(textContent.length).toBeGreaterThan(20_000);
  }, 60_000);
});

describe("extractReaderFromHtml（読み直しで変わる値・入れ子の noscript・実体参照になる文字の数）", () => {
  const sentence = "これは本文の文章です、読点もあります、長めの段落です。";
  const para = `<p>${sentence.repeat(10)}</p>`.repeat(6);
  const page = (body: string) => `<!doctype html><html><head><title>T</title></head><body><article>${body}</article></body></html>`;
  const short = "<p>短い本文です、読点もあります。</p>";
  const read = (html: string) => extractReaderFromHtml(html, "https://example.com/a");
  /** 二重に実体参照で書いた、国際化ドメイン名の URL。書き出して読み直すたびに 1 段ずつ解ける */
  const hiddenHost = (n: number) =>
    `https://${Array.from({ length: n }, (_, i) => `&amp;#x${(0x4e00 + (i % 20000)).toString(16)};`).join("")}/x`;
  /** 読み直しを通る置き方。やり直し（本文が短い）と、noscript の中の画像の取り出し */
  const hidingPlaces: Array<[string, (url: string) => string]> = [
    ["やり直しで読み直すリンク", (url) => page(`${short}<p><a href="${url}">link</a></p>`)],
    ["やり直しで読み直す画像", (url) => page(`${short}<p><img src="${url}" srcset="${url} 2x"></p>`)],
    ["noscript の中の画像", (url) => page(`${para}<p><img src="a.gif" data-x="1"><noscript><img src="${url}"></noscript></p>${para}`)],
    ["noscript の中で画像を包むリンク", (url) => page(`${para}<p><img src="a.gif"><noscript><a href="${url}"><img src="b.jpg"></a></noscript></p>${para}`)],
    ["body の中の base", (url) => `<!doctype html><html><body><base href="${url}"><article>${short}<p><a href="x">y</a></p></article></body></html>`],
  ];
  /** new URL に渡ったホスト名の長さの最大（長いホスト名は new URL の中で時間が 2 乗に伸び、途中で打ち切れない） */
  const longestHost = (run: () => unknown): number => {
    const Original = globalThis.URL;
    let longest = 0;
    vi.stubGlobal(
      "URL",
      class extends Original {
        constructor(url: string | URL, base?: string | URL) {
          super(url, base);
          longest = Math.max(longest, this.hostname.length);
        }
      },
    );
    try {
      run();
    } finally {
      vi.unstubAllGlobals();
    }
    return longest;
  };
  const withoutAttrEscape = <T>(run: () => T): T => {
    escapeAmpersandsInAttributes(false);
    try {
      return run();
    } finally {
      escapeAmpersandsInAttributes(true);
    }
  };

  it.each(hidingPlaces)("実体参照で隠した長いホスト名は、読み直した後も new URL に渡らない（%s）", (_, place) => {
    // body の中の base は長さの上限（4096 字）に収まる数にする
    for (const n of [400, 3000]) {
      const html = place(hiddenHost(n));
      if (html.includes("<base") && n > 400) continue;
      expect(longestHost(() => read(html)), String(n)).toBeLessThanOrEqual(320);
    }
  });

  it.each(hidingPlaces)("属性の書き出しの部品が効かなくても、使う直前の確かめ直しで止まる（%s）", (_, place) => {
    for (const n of [400, 3000]) {
      const html = place(hiddenHost(n));
      if (html.includes("<base") && n > 400) continue;
      expect(longestHost(() => withoutAttrEscape(() => read(html))), String(n)).toBeLessThanOrEqual(320);
    }
  });

  it("読み直しても、属性の値はページに書かれたとおりに残る", () => {
    const { content } = read(page(`${short}<p><a href="/p?a=1&amp;amp;b=2&amp;#x4e00;" title="R&amp;amp;D">link</a></p>`));
    // ブラウザが読む値は ?a=1&amp;b=2&#x4e00; と R&amp;D。読み直しで & や 1 文字に解けない
    expect(content).toContain('href="https://example.com/p?a=1&amp;amp;b=2&amp;#x4e00;"');
    expect(content).toContain('title="R&amp;amp;D"');
  });

  type LazyRoot = { querySelectorAll(selector: string): Iterable<{ getAttribute(name: string): string | null }> };
  /** 遅延読み込みの調べに渡った画像のうち、値に空白がある（正規表現の時間が伸びる）ものの数。呼ばれた回ごと */
  const spacedLazyValues = (html: string): number[] => {
    const seen: number[] = [];
    // 内部の名前に頼るので、呼ばれることも確かめる。重い調べそのものは動かさない
    const lazy = vi.spyOn(Readability.prototype as unknown as { _fixLazyImages(root: LazyRoot): void }, "_fixLazyImages");
    lazy.mockImplementation((root) => {
      seen.push(Array.from(root.querySelectorAll("img")).filter((img) => /\s/.test(img.getAttribute("data-x") ?? "")).length);
    });
    try {
      read(html);
    } catch {
      // 読めたかどうかは見ない
    } finally {
      lazy.mockRestore();
    }
    return seen;
  };
  // 読み直しで値が変わっても、重い調べに渡らないことを確かめる
  const hiddenSpace = page(`${short}${`<img data-x="${".jpg".repeat(990)}&amp;#32;z">`.repeat(120)}`);

  it("実体参照で隠した空白は、読み直した後も現れない", () => {
    const seen = spacedLazyValues(hiddenSpace);
    expect(seen.length).toBeGreaterThan(1);
    expect(Math.max(...seen)).toBe(0);
  });

  it("属性の書き出しの部品が効かなくても、空白が現れた値は調べる直前に手間の上限まで落とす", () => {
    const seen = withoutAttrEscape(() => spacedLazyValues(hiddenSpace));
    // 部品が無いと、やり直しの回に空白が現れる。残るのは手間の上限（約 37 枚ぶん）に収まる数だけ
    expect(Math.max(...seen)).toBeGreaterThan(0);
    expect(Math.max(...seen)).toBeLessThan(60);
  });

  it("noscript の中の noscript は落とす（同じ中身を、段の数だけ書き出して読み直さない）", () => {
    type Node = { tagName?: string };
    const single = vi.spyOn(Readability.prototype as unknown as { _isSingleImage(node: Node): boolean }, "_isSingleImage");
    try {
      const nested = `${"<noscript>".repeat(30)}<img src="/deep.jpg">${"</noscript>".repeat(30)}`;
      read(page(`${para}<p><img src="p.gif">${nested}</p>${para}`));
      expect(single.mock.calls.filter(([node]) => node.tagName === "NOSCRIPT")).toHaveLength(1);
    } finally {
      single.mockRestore();
    }
    // 外側の noscript の画像は、これまでどおり取り出す
    const { content } = read(page(`${para}<p><img src="q.gif"><noscript><div><noscript><img src="/deep.jpg"></noscript><img src="/shallow.jpg"></div></noscript></p>${para}`));
    expect(content).toContain(encodeURIComponent("https://example.com/shallow.jpg"));
    expect(content).not.toContain("deep.jpg");
  });

  const count = (text: string, part: string) => text.split(part).length - 1;

  it.each([
    ["引用符", '"'],
    ["&", "&"],
  ])("%s が非常に多く詰まった属性は落として、本文は読む", (_, ch) => {
    const started = process.cpuUsage();
    const { content, textContent } = read(page(`${para}<p title='${ch.repeat(1_000_000)}'>印のある段落です。</p>`));
    const used = process.cpuUsage(started);
    expect(textContent).toContain("印のある段落です");
    expect(content).not.toContain("title=");
    // 落とさないと、書き出して読み直すたびに 100 万個の実体参照を解く（数秒と 1GB 近いメモリ）
    expect((used.user + used.system) / 1e6).toBeLessThan(2);
  }, 60_000);

  it("実体参照になる文字は、ページ全体で上限まで残す", () => {
    // 1 つ 500 個 × 2000 属性 = 100 万個。残るのは 40 万個ぶん（800 属性）
    const spans = Array.from({ length: 2000 }, (_, i) => `<span title='${'"'.repeat(500)}'>${i} </span>`).join("");
    const { content } = read(page(`${para}<p>${spans}</p>`));
    expect(count(content, "title=")).toBe(800);
  }, 60_000);

  it("大きな値が並ぶページでも、ふつうのリンクの & は落ちない", () => {
    // JSON を入れた data-* のような値（1 つで 1000 個を超える）は、別の枠に数える
    const blob = `{${'"k":"v",'.repeat(8000)}"u":"/p?a=1&amp;b=2"}`;
    const blobs = `<p data-props='${blob}'>${sentence}</p>`.repeat(6);
    const links = Array.from({ length: 300 }, (_, i) => `<a href="/ref?id=${i}&amp;lang=ja">[${i}]</a> `).join("");
    const { content } = read(page(`${para}${blobs}<p>${links}</p>`));
    expect(count(content, "&amp;lang=ja")).toBe(300);
    // 1 つ約 32,000 個なので、残るのは 3 つ（10 万個まで）
    expect(count(content, "data-props=")).toBe(3);
  }, 60_000);
});
