import { createRequire } from "node:module";
import { parseHTML } from "linkedom";
import { describe, it, expect } from "vitest";
import { exceedsParseBudget } from "./html-prescan";

const BIG = 1_000_000_000;
// url-reader が使う上限と同じ大きさ
const BUDGET = { maxDepth: 264, maxWork: 3_400_000 };

/** linkedom の作る木をたどって測った、要素の最大の深さ */
function treeDepth(html: string): number {
  type Node = { nodeType: number; childNodes: ArrayLike<unknown> };
  const { document } = parseHTML(html);
  let max = 0;
  const stack: Array<[Node, number]> = [[document as unknown as Node, 0]];
  for (let item = stack.pop(); item; item = stack.pop()) {
    const [node, depth] = item;
    max = Math.max(max, depth);
    for (const child of Array.from(node.childNodes) as Node[]) {
      if (child.nodeType === 1) stack.push([child, depth + 1]);
    }
  }
  return max;
}

/** 断られない最小の深さの上限 */
function countedDepth(html: string): number {
  let lo = 0;
  let hi = 2000;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (exceedsParseBudget(html, { maxDepth: mid, maxWork: BIG })) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const PIECES = [
  "<div>", "<div>", "<span>", "<b>", "<ul>", "<table>", "<select>", "</div>", "</span>", "</b>", "</ul>", "</table>",
  "<li>", "<p>", "<td>", "<tr>", "<option>", "<tbody>", "<h2>", "<dt>", "<dd>",
  "<br>", "<img src=a.png>", "<hr>", "<input>", "<br/>",
  "<div/>", "<span />",
  "<svg>", "</svg>", "<math>", "</math>", "<path/>", "<g>", "<svg><foreignObject><div/>", "</foreignObject>",
  "<mi>", "<desc>",
  "</x>", "</p>", "</br>", "</li>", "</img>",
  "<script>a<div></script>", "<style><p></style>", "<textarea><div></textarea>", "<title><b></title>",
  "<textarea><script></textarea>", "<script/>",
  "<!-- <div> -->", "<!doctype html>", "<?xml version='1.0'?>", "<![CDATA[<div>]]>", "<!-->",
  '<a title="x>y">', "<a title='<div>'>", '<a b=c"d>', "<a b=c/>", "<DIV>", "</Div>", "<SVG>",
  "<html>", "<head>", "<body>", "</body>", "</html>",
  "text", " ", "&lt;div&gt;", "a < b",
];

const TAILS = ["", "", "", "<div", "<div a=", '<div a="x', "</div", "<", "<br", "<!--", "<p ", "<svg", "<x/"];

/** 種を固定した乱数（mulberry32） */
function seeded(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
}

describe("exceedsParseBudget の深さは linkedom の木と同じ", () => {
  it("混ぜた形の 300 個で一致する", () => {
    const rand = seeded(20261223);
    for (let i = 0; i < 300; i += 1) {
      let html = "";
      const length = 1 + rand(60);
      for (let j = 0; j < length; j += 1) html += PIECES[rand(PIECES.length)];
      html += TAILS[rand(TAILS.length)];
      expect(countedDepth(html), JSON.stringify(html)).toBe(treeDepth(html));
    }
  });

  it.each([...PIECES, ...TAILS, "<div></p>", "<div></br>", "<div><div", "<p><div"])("%j", (piece) => {
    expect(countedDepth(piece)).toBe(treeDepth(piece));
  });
});

describe("exceedsParseBudget は読み込みが伸びる形を断る", () => {
  const deep = "<div>".repeat(200);
  it.each([
    ["<div></x> の繰り返し", "<div></x>".repeat(60_000)],
    ["<div/> の繰り返し", "<div/>".repeat(60_000)],
    ["閉じない div", "<div>".repeat(120_000)],
    ["textarea の中の script のあと", "<textarea><script></textarea>" + "<div>".repeat(100_000)],
    ["深い所の対応の無い閉じタグ", deep + "</x>".repeat(2_000_000)],
    ["深い所の開閉の繰り返し", deep + "<a></a>".repeat(1_000_000)],
  ])("%s", (_name, html) => {
    const started = performance.now();
    expect(exceedsParseBudget(html, BUDGET)).toBe(true);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

it.each(["svg", "math"])("%s は、開く手間を重く数える", (tag) => {
  const budget = { maxDepth: 264, maxWork: 1275 };
  expect(exceedsParseBudget("<div>".repeat(50), budget)).toBe(false);
  expect(exceedsParseBudget(`<${tag}>`.repeat(50), budget)).toBe(true);
});

describe("exceedsParseBudget はふつうのページを通す", () => {
  const row = '<div class="a" id="b" data-x="c">x</div>';
  it.each([
    ["要素 2,000・属性 3 個ずつ・深さ 15", "<div>".repeat(14) + row.repeat(2000) + "</div>".repeat(14)],
    ["閉じタグの無い li 5,000 個", "<ul>" + "<li>item".repeat(5000) + "</ul>"],
    ["script の中の <div 3 万回", '<script>var s = "' + "<div".repeat(30_000) + '";</script>'],
    ["svg の中の path 3 万個", "<svg>" + "<path/>".repeat(30_000) + "</svg>"],
    ["閉じた svg の図記号 5,000 個", '<svg><title>t</title><path d="M0"/></svg>'.repeat(5000)],
  ])("%s", (_name, html) => {
    expect(exceedsParseBudget(html, BUDGET)).toBe(false);
  });

  it("8 MB 近い平たいページも、数秒で終わる", () => {
    const html = "<p>文</p>".repeat(140_000) + "<p>" + "a".repeat(6 * 1024 * 1024) + "</p>";
    const started = performance.now();
    expect(exceedsParseBudget(html, BUDGET)).toBe(false);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("htmlparser2 の版", () => {
  it("ここで使う解析器と、linkedom が使う解析器が同じファイル", () => {
    const here = createRequire(import.meta.url);
    const fromLinkedom = createRequire(here.resolve("linkedom"));
    expect(here.resolve("htmlparser2")).toBe(fromLinkedom.resolve("htmlparser2"));
  });
});

describe("exceedsParseBudget の要素数の上限", () => {
  const budget = { maxDepth: 264, maxWork: BIG, maxElements: 1000 };
  it("上限までは通し、1 つ超えたら断る（閉じタグの要らない要素も数える）", () => {
    expect(exceedsParseBudget("<p>x</p>".repeat(1000), budget)).toBe(false);
    expect(exceedsParseBudget("<p>x</p>".repeat(1001), budget)).toBe(true);
    expect(exceedsParseBudget("<br>".repeat(1001), budget)).toBe(true);
  });

  it("script の中のタグは数えない", () => {
    expect(exceedsParseBudget("<script>" + "<p>".repeat(5000) + "</script>", budget)).toBe(false);
  });

  it("上限を渡さなければ数えない", () => {
    expect(exceedsParseBudget("<p>x</p>".repeat(5000), { maxDepth: 264, maxWork: BIG })).toBe(false);
  });
});

describe("exceedsParseBudget の属性と文字の節の上限", () => {
  const budget = { maxDepth: 264, maxWork: BIG, maxAttributes: 256, maxAttrWeight: 100_000, maxTextNodes: 1000 };
  const attrs = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`).join(" ");

  it("1 つのタグの属性は上限まで通し、超えたら断る（次のタグでは数え直す）", () => {
    expect(exceedsParseBudget(`<p ${attrs(256)}></p>`, budget)).toBe(false);
    expect(exceedsParseBudget(`<p ${attrs(257)}></p>`, budget)).toBe(true);
  });

  it("上限内の属性を持つ要素を並べても、合計で断る", () => {
    expect(exceedsParseBudget(`<p ${attrs(10)}></p>`.repeat(1000), budget)).toBe(false);
    expect(exceedsParseBudget(`<p ${attrs(10)}></p>`.repeat(1001), budget)).toBe(true);
  });

  it.each([
    ["実体参照の連打", "<p>" + "&gt".repeat(1001)],
    ["そのまま書かれた記号の連打", "<p>" + ">".repeat(1001)],
    ["コメントの連打", "<!---->".repeat(1001)],
  ])("%sは断る", (_name, html) => {
    expect(exceedsParseBudget(html, budget)).toBe(true);
  });

  it("script / style の中の記号は数えない", () => {
    const code = "if (a < b && c > d) {}".repeat(1000);
    expect(exceedsParseBudget(`<script>${code}</script><style>${code}</style>`, budget)).toBe(false);
  });
});
