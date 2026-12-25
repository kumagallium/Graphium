import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { extractFromHtml, fetchPageAsText } from "./url-fetcher";
import { setHostResolverForTest } from "./safe-fetch";
import { host } from "../host/index";

// guardedFetch は fetchPinned を持つ端末では標準の fetch を通らない。このファイルの試験は globalThis.fetch の
// 差し替えで応答を作るので、外しておく（アドレスの固定は safe-fetch.test.ts と pinned-fetch.test.ts で確かめる）
host.net.fetchPinned = undefined;

describe("extractFromHtml", () => {
  it("&amp;lt; を二重デコードせず &lt; のまま残す", () => {
    const { text } = extractFromHtml("<body><p>a &amp;lt; b &lt; c</p></body>");
    expect(text).toContain("a &lt; b < c");
  });

  it("`</script >` でも script ブロックを除去する", () => {
    const { text } = extractFromHtml("<body><script>evil()</script ><p>keep</p></body>");
    expect(text).not.toContain("evil");
    expect(text).toContain("keep");
  });

  it("<title> からタイトルを抽出する", () => {
    const html = "<html><head><title>Page Title</title></head><body><p>body</p></body></html>";
    const { title } = extractFromHtml(html);
    expect(title).toBe("Page Title");
  });

  it("OGP タイトルが存在すれば <title> より優先する", () => {
    const html = `
      <html><head>
        <title>Page Title</title>
        <meta property="og:title" content="OG Title" />
      </head><body><p>body</p></body></html>
    `;
    const { title } = extractFromHtml(html);
    expect(title).toBe("OG Title");
  });

  it("og:description / meta description を拾う", () => {
    const html = `
      <html><head>
        <meta property="og:description" content="OG desc" />
        <meta name="description" content="meta desc" />
      </head></html>
    `;
    const { description } = extractFromHtml(html);
    expect(description).toBe("OG desc");
  });

  it("空白だけの description は trim して空文字にする（title と同じ扱いに揃える）", () => {
    const html = `
      <html><head>
        <meta property="og:description" content="   " />
      </head></html>
    `;
    const { description } = extractFromHtml(html);
    expect(description).toBe("");
  });

  it("script / style / nav / header / footer を除去する", () => {
    const html = `
      <html><head><title>T</title></head>
      <body>
        <nav>NAV CONTENT</nav>
        <header>HEADER CONTENT</header>
        <script>var x = 1;</script>
        <style>.a{color:red}</style>
        <main>Main Text</main>
        <footer>FOOTER CONTENT</footer>
      </body></html>
    `;
    const { text } = extractFromHtml(html);
    expect(text).not.toContain("NAV CONTENT");
    expect(text).not.toContain("HEADER CONTENT");
    expect(text).not.toContain("FOOTER CONTENT");
    expect(text).not.toContain("var x");
    expect(text).not.toContain(".a{color");
    expect(text).toContain("Main Text");
  });

  it("HTML エンティティをデコードする", () => {
    const html = "<html><body><p>Tom &amp; Jerry &lt;3</p></body></html>";
    const { text } = extractFromHtml(html);
    expect(text).toContain("Tom & Jerry <3");
  });

  it("本文が maxTextChars を超えたら truncate マーカー付きで切り詰める", () => {
    const body = "x".repeat(200);
    const html = `<html><body><p>${body}</p></body></html>`;
    const { text } = extractFromHtml(html, 50);
    expect(text.length).toBeLessThanOrEqual(100); // 50 chars + marker
    expect(text).toContain("[... truncated]");
  });
});

describe("fetchPageAsText の宛先検査（メタデータ宛・リダイレクト）", () => {
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  // 実際の DNS に出ないよう、名前解決は公開アドレスに固定する
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  it("公開ホストからメタデータ宛への 302 は、その GET を送らずに 403", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(redirect("http://169.254.169.254/latest/meta-data/"));
    await expect(fetchPageAsText("https://public.example.com/a")).rejects.toMatchObject({ status: 403 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("メタデータ宛の直接指定は fetch せずに 403", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(fetchPageAsText("http://169.254.169.254/")).rejects.toMatchObject({ status: 403 });
    expect(spy).not.toHaveBeenCalled();
  });

  it("LAN 宛は止めない", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<html><head><title>t</title></head><body>hi</body></html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    await expect(fetchPageAsText("http://192.168.1.10/doc")).resolves.toMatchObject({ title: "t" });
  });
});

describe("extractFromHtml のメタ情報（抜き出し方は変えない）", () => {
  it("属性の順（property / name が content より前）と、値の中の > を今までどおり扱う", () => {
    const html = `<html><head>
      <META data-x="1" PROPERTY='og:title' data-y="2" CONTENT="a > b">
      <meta content="順が逆" name="description">
      <meta name="description" content="second">
    </head></html>`;
    const r = extractFromHtml(html);
    expect(r.title).toBe("a > b");
    expect(r.description).toBe("second");
  });

  it("属性を持つ <title> と、閉じ方が崩れた <title> の扱い", () => {
    expect(extractFromHtml('<title lang="ja"> T </title>').title).toBe("T");
    expect(extractFromHtml("<title>a<b></title><title>ok</title>").title).toBe("ok");
  });
});

describe("extractFromHtml は細工された入力でも時間が膨らまない", () => {
  const MB = 1024 * 1024;
  const fill = (s: string) => s.repeat(Math.ceil(MB / s.length)).slice(0, MB);
  const cases: [string, string][] = [
    ["閉じない meta（og:title）", fill('<meta property="og:title" ')],
    ["閉じない meta（content まで）", fill('<meta property="og:title" content="')],
    ["閉じない description", fill('<meta name="description" ')],
    ["閉じない title", fill("<title")],
    ["閉じない head", fill("<head")],
    ["閉じない引用符の巨大な 1 行", '<meta content="' + fill("x>")],
  ];
  it.each(cases)("%s: 1 MiB が数秒で終わる", (_name, html) => {
    const started = performance.now();
    extractFromHtml(html);
    expect(performance.now() - started).toBeLessThan(5000);
  }, 60_000);

  it("深い入れ子の 1 MiB も、長さに比例する時間で終わる", () => {
    for (const unit of ["<div>", "<b>x", "<a></b>"]) {
      const started = performance.now();
      extractFromHtml("<p>head</p>" + fill(unit));
      expect(performance.now() - started, unit).toBeLessThan(10_000);
    }
  }, 120_000);

  // 解析器とこちらでタグの読み方が食い違いやすい形（入れ子の上限をすり抜けないことを固定する）
  it.each([
    ["数えにくい要素の交互", "", "<li><dt>"],
    ["すぐ閉じるコメントの後ろ", "<!-->", "<div>"],
    ["自己終了の script", "<script/>", "<div>"],
    ["属性名の後ろの引用符", '<b =">', "<div>"],
    ["値の中の等号と引用符", '<b x=y=">', "<div>"],
    ["閉じタグの属性", '</x a=">', "<div>"],
    ["宣言の中のコメント開始", "<!x <!--x>", "<div>"],
    ["空白でない区切りを含むタグ名", "", "<x\u00a0></x>"],
    ["svg の desc 内の自己終了", "<svg><desc>", "<g/>"],
    ["属性の多いタグ", "<div ", "a "],
    ["小なりの連続", "", "<"],
    ["空のコメントの連続", "", "<!---->"],
    ["CDATA の連続", "", "<![CDATA[x]]>"],
    ["名前の無い閉じタグの連続", "", "</3>"],
    ["閉じ忘れの段落と、段落を閉じる要素の交互", "", "<p>a<ul><li>b</ul>"],
    ["閉じ忘れの入力欄の連続", "<select>", "<option>a<input>"],
  ])("%s: 512 KiB が数秒で終わる", (_name, head, unit) => {
    const html = head + fill(unit).slice(0, MB / 2);
    const started = performance.now();
    extractFromHtml(html);
    expect(performance.now() - started).toBeLessThan(5000);
  }, 120_000);

  it("上限より深い所の本文も残る", () => {
    expect(extractFromHtml("<div>".repeat(5000) + "奥の本文", 100_000).text).toContain("奥の本文");
  });

  it("説明の値に <meta という文字があっても取れる", () => {
    const html = '<meta name="description" content="How to use <meta charset> in HTML">';
    expect(extractFromHtml(html).description).toBe("How to use <meta charset> in HTML");
  });

  it("textarea の中のタグ風の文字は本文の文字として残り、コメントは残らない", () => {
    const { text } = extractFromHtml("<body><textarea><b>x</textarea><!-- hidden --><p>a < b</p></body>");
    expect(text).toContain("<b>x");
    expect(text).toContain("a < b");
    expect(text).not.toContain("hidden");
  });

  it("閉じ忘れの多いふつうのページは、本文が切れない", () => {
    const html = "<ul>" + "<li>item".repeat(5000) + "</ul>" + "<p>para".repeat(5000) + "<p>末尾</p>";
    expect(extractFromHtml(html, 1_000_000).text).toContain("末尾");
    const svg = "<svg>" + "<path d='M0 0'/>".repeat(5000) + "</svg><p>末尾</p>";
    expect(extractFromHtml(svg, 1_000_000).text).toContain("末尾");
  });
});

describe("fetchPageAsText の読み取りの上限", () => {
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  it("大きすぎる本文は失敗にせず、途中で読むのをやめて先頭から抜き出す", async () => {
    let pulled = 0;
    let cancelled = false;
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(enc.encode(pulled === 1 ? "<title>big</title>" : "a".repeat(64 * 1024)));
      },
      cancel() {
        cancelled = true;
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(body, { status: 200, headers: { "content-type": "text/html" } }),
    );
    await expect(fetchPageAsText("https://public.example.com/big")).resolves.toMatchObject({ title: "big" });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(64);
  });
});

describe("extractFromHtml はタグ名が何であっても例外にしない", () => {
  it.each([
    ["<p>List<Constructor> items</p>", ["List", "items"]],
    ["<p>body</p><constructor/>", ["body"]],
    ["<p>a</p><constructor>", ["a"]],
    ["<p>a</p><toString>b</toString>", ["a", "b"]],
    ["<p>a</p><__proto__><p>b</p>", ["a", "b"]],
    ["<p>a</p><hasOwnProperty>b", ["a", "b"]],
    ["<p>a</p></constructor><p>b</p>", ["a", "b"]],
  ])("%s", (html, kept) => {
    const { text } = extractFromHtml(html);
    for (const word of kept) expect(text).toContain(word);
  });
});

describe("extractFromHtml のタグの区切りは HTML の規則に合わせる", () => {
  it("引用符の無い値の途中の引用符は、値の一部", () => {
    const { text } = extractFromHtml('<a href=/s?q="foo>link</a><p>rest of page</p>');
    expect(text).toContain("link");
    expect(text).toContain("rest of page");
  });

  it("後ろの引用符まで飛ばして、途中の本文を失わない", () => {
    const { text } = extractFromHtml('<p>before</p><a href=/s?q="x>l</a><p>middle</p><p title="t">after</p>');
    for (const word of ["before", "l", "middle", "after"]) expect(text).toContain(word);
  });

  it("引用符の無い値が / で終わっても自己終了にしない（script の中身は本文に出ない）", () => {
    const { text } = extractFromHtml("<p>a</p><script src=/js/>code</script><p>z</p>");
    expect(text).not.toContain("code");
    expect(text).toContain("z");
    expect(extractFromHtml("<svg><g data-x=/a/>inside</g></svg>").text).toContain("inside");
  });

  it("引用符つきの値の中の >・自己終了・値の後ろの / はこれまでどおり", () => {
    expect(extractFromHtml('<p title="a > b" data-y = \'c>d\'>body</p>').text).toBe("body");
    expect(extractFromHtml('<p>a</p><script src="x.js"/><p>z</p>').text).toContain("z");
    expect(extractFromHtml('<p>a</p><script src="x.js" />hidden').text).toContain("hidden");
  });

  it("HTML の位置の自己終了は、後ろに終了タグがあれば中身を囲む（コードや CSS は本文に出ない）", () => {
    for (const html of [
      "<p>a</p><script src=x.js />var secret=1;</script><p>z</p>",
      "<p>a</p><style />.secret{}</style><p>z</p>",
    ]) {
      const { text } = extractFromHtml(html);
      expect(text, html).not.toContain("secret");
      expect(text, html).toContain("a");
      expect(text, html).toContain("z");
    }
  });

  it("SVG の中の自己終了は、後ろに同じ名前の終了タグがあっても閉じたことにする", () => {
    const { text } = extractFromHtml("<svg><style/></svg><p>b</p><style>.x{}</style><p>z</p>");
    expect(text).toContain("b");
    expect(text).toContain("z");
    expect(text).not.toContain(".x{}");
  });

  it("XHTML の書き方の自己終了は、後ろの本文を飲み込まない", () => {
    for (const html of [
      '<html><head><script src="a.js"/></head><body><p>BODY</p><script>x()</script><p>AFTER</p></body></html>',
      '<html><head></head><body><script src="a.js"/><p>BODY</p><script>x()</script><p>AFTER</p></body></html>',
    ]) {
      expect(extractFromHtml(html).text.split(/\s+/), html).toEqual(["BODY", "AFTER"]);
    }
  });

  it("自己終了の <title /> の後ろで、タグの文字が本文に入らない", () => {
    for (const html of [
      "<head><title /></head><body><p>BODY</p><svg><title>icon</title></svg></body>",
      "<title /><body><p>BODY</p></body></title>",
    ]) {
      const { text } = extractFromHtml(html);
      expect(text, html).toContain("BODY");
      expect(text, html).not.toContain("<");
    }
  });

  it("自己終了の <svg/>・<math/> は閉じた扱いで、後ろの要素は HTML の位置のまま", () => {
    for (const html of [
      "<p>a</p><svg/><script src=x.js />var secret=1;</script><p>z</p>",
      "<p>a</p><math /><style />.secret{}</style><p>z</p>",
    ]) {
      expect(extractFromHtml(html).text.split(/\s+/), html).toEqual(["a", "z"]);
    }
    expect(extractFromHtml('<svg><path d="M0 0"/><text>label</text></svg><p>z</p>').text.split(/\s+/)).toEqual([
      "label",
      "z",
    ]);
  });

  it.each(["<script/>x", "<script/></scriptx>", "<style/><body>", "<title/></head>"])(
    "%s の繰り返し 2 MiB が、末尾に終了タグがあっても数秒で終わる",
    (unit) => {
      const html = unit.repeat(Math.ceil((2 * 1024 * 1024) / unit.length)) + "</script></style></title>";
      const started = performance.now();
      extractFromHtml(html);
      expect(performance.now() - started).toBeLessThan(10_000);
    },
    60_000,
  );

  it("終了タグの属性の値にある > は、タグの終わりにしない", () => {
    const { text } = extractFromHtml('<script>x</script data-a=">tail"><p>z</p>');
    expect(text).toBe("z");
  });

  it.each(["<a x=", '<a x="', "<a x= ", "<a x/", '<a =" ', "<script></script x="])(
    "%s の繰り返し 1 MiB が数秒で終わる",
    (unit) => {
      const html = unit.repeat(Math.ceil((1024 * 1024) / unit.length));
      const started = performance.now();
      extractFromHtml(html);
      expect(performance.now() - started).toBeLessThan(5000);
    },
    30_000,
  );
});

describe("extractFromHtml は読み込みが伸びる形の本文を読まない", () => {
  it("深い所で開閉を繰り返す形は、題と説明だけを返す", () => {
    const html =
      '<title>T</title><meta name="description" content="D">' + "<div>".repeat(1900) + "<a></a>".repeat(100_000) + "本文";
    const started = performance.now();
    expect(extractFromHtml(html)).toEqual({ title: "T", description: "D", text: "" });
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

// 期待値は、解析器に生の HTML をそのまま渡したときの結果と同じ
describe("extractFromHtml の段落の切れ目は、これまでの読み方のまま", () => {
  it.each([
    ["コメントの位置で文がつながらない", "<body>前<!-- 区切り -->後</body>", "前\n\n後"],
    ["CDATA もコメントと同じに読む（中の > で切らない）", "<body>前<![CDATA[ 中 > 身 ]]>後</body>", "前\n\n後"],
    ["名前の無い閉じタグもコメントと同じに読む", "前</3>後", "前\n\n後"],
    ["閉じ忘れた段落の後ろのリスト", "<div><p>段落<ul><li>項目</ul>続き</div>次", "段落\n\n項目\n\n続き\n次"],
    ["閉じ忘れた段落の後ろの nav と段落", "<p>段落 1<p>段落 2<nav>n</nav>続き <p>段落 3</p>", "段落 1\n\n段落 2\n続き \n段落 3"],
    ["段落の中の区切り線", "<div><p>前<hr>後</div>次", "前\n\n後\n次"],
    ["段落の中の見出し", "<p>前<h2>見出し</h2>後<p>次", "前\n\n見出し\n後\n次"],
    ["段落の中の div と、残った閉じタグ", "<p>a<div>b</div>c</p>d", "a\n\nb\nc\n\nd"],
    ["閉じタグを省いた表", "<table><tr><td>a<td>b<tr><td>c</table>末尾", "a\n\nb\n\nc\n\n末尾"],
    ["閉じタグを省いた定義リスト", "<dl><dt>語<dd>説明<dt>語 2<dd>説明 2</dl>", "語\n\n説明\n\n語 2\n\n説明 2"],
    [
      "閉じタグを省いたフォーム",
      "<form><p>名前<input><p>種類<select><option>a<option>b</select><button>送る</button></form>後",
      "名前\n\n種類\n\na\n\nb\n\n送る\n\n後",
    ],
    ["引用の中の段落", "<p>1<blockquote>引用<p>2</blockquote>3", "1\n\n引用\n2\n\n3"],
    ["空白の入った閉じタグ", "<div>中</ div>外", "中\n外"],
    ["xmp の中はそのままの文字", '<xmp><a href="u">a < b &amp; c</a></xmp>', '<a href="u">a < b &amp; c</a>'],
  ])("%s", (_name, html, expected) => {
    expect(extractFromHtml(html).text).toBe(expected);
  });

  it("コメントの中身は本文に出ない", () => {
    expect(extractFromHtml("<p>a</p><!-- <p>隠し</p> --><![CDATA[<p>隠し 2</p>]]><p>b</p>").text).toBe("a\n\nb");
  });
});
