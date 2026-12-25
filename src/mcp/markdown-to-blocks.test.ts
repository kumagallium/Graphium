// markdown-to-blocks.ts の変換ロジックの回帰テスト。
// scripts/claude-code-skill/save-to-graphium/save.mjs との重複実装であり、
// 末尾の describe で save.mjs を実際に動かし、同じ Markdown から同じブロックが出るかを突き合わせる。

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it, expect } from "vitest";
import { stashMath } from "../features/math/markdown-math";
import {
  markdownToBlocks,
  parseInlineContent,
  stashMathAndScripts,
  type Block,
} from "./markdown-to-blocks";
import { blocksToMarkdown } from "./note-text";
import { CODE_LANGUAGES } from "../lib/code-language";

/** BlockNote のブロック content からプレーンテキストだけを取り出す小ヘルパー */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((c) => {
      const item = c as Record<string, unknown>;
      if (typeof item.text === "string") return item.text;
      if (Array.isArray(item.content)) return textOf(item.content);
      return "";
    })
    .join("");
}

describe("markdownToBlocks", () => {
  it("見出しを heading ブロックに変換する", () => {
    const blocks = markdownToBlocks("# Title\n## Sub\n### SubSub");
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toMatchObject({ type: "heading" });
    expect((blocks[0].props as Record<string, unknown>).level).toBe(1);
    expect(textOf(blocks[0].content)).toBe("Title");
    expect((blocks[1].props as Record<string, unknown>).level).toBe(2);
    expect((blocks[2].props as Record<string, unknown>).level).toBe(3);
  });

  it("空行区切りの段落を paragraph ブロックに変換する", () => {
    const blocks = markdownToBlocks("Hello\nworld\n\nSecond paragraph");
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe("paragraph");
    expect(textOf(blocks[0].content)).toBe("Hello world");
    expect(textOf(blocks[1].content)).toBe("Second paragraph");
  });

  it("引用の行を quote ブロックに変換する（続く行は 1 つ、印だけの行で区切る）", () => {
    const blocks = markdownToBlocks("前の段落\n> 一つ目の\n> **続き**\n>\n> 二つ目\n後の段落");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "quote", "quote", "paragraph"]);
    expect(blocks.map((b) => textOf(b.content))).toEqual(["前の段落", "一つ目の 続き", "二つ目", "後の段落"]);
    expect(blocks[1].props).toEqual({ textColor: "default", backgroundColor: "default" });
  });

  it("空白なしの引用・入れ子・箇条書き入りの引用も quote にする", () => {
    const blocks = markdownToBlocks(">引用\n\n> > 入れ子\n\n> 前置き\n> - 項目 1\n> - 項目 2");
    expect(blocks.every((b) => b.type === "quote")).toBe(true);
    expect(blocks.map((b) => textOf(b.content))).toEqual(["引用", "入れ子", "前置き", "- 項目 1", "- 項目 2"]);
  });

  it("行頭の不等号とコードの中の > は引用にしない", () => {
    expect(markdownToBlocks(">100 K で測る").map((b) => [b.type, textOf(b.content)])).toEqual([["paragraph", ">100 K で測る"]]);
    expect(markdownToBlocks("温度は\n>=5 の範囲")).toHaveLength(1);
    expect(markdownToBlocks("```\n> x\n```").map((b) => b.type)).toEqual(["codeBlock"]);
  });

  it("印だけの引用は何も残さない", () => {
    expect(markdownToBlocks(">\n>").map((b) => b.type)).toEqual(["paragraph"]);
  });

  it("箇条書き（- と番号付き）を bulletListItem ブロックに変換する", () => {
    const blocks = markdownToBlocks("- item1\n* item2\n1. item3");
    expect(blocks).toHaveLength(3);
    for (const b of blocks) {
      expect(b.type).toBe("bulletListItem");
    }
    expect(textOf(blocks[0].content)).toBe("item1");
    expect(textOf(blocks[1].content)).toBe("item2");
    expect(textOf(blocks[2].content)).toBe("item3");
  });

  it("フェンスの言語名を、エディタが描ける名前に読み替える（そのままだとノートが開けない）", () => {
    const lang = (md: string) => (markdownToBlocks(md)[0].props as Record<string, unknown>).language;
    expect(lang("```bash\nls\n```")).toBe("shellscript");
    expect(lang("```sh\nls\n```")).toBe("shellscript");
    expect(lang("```env\nA=1\n```")).toBe("text");
    expect(lang("```\nplain\n```")).toBe("text");
    expect(lang("```json\n{}\n```")).toBe("json");
  });

  it("フェンス付きコードブロックを codeBlock に変換する（インライン装飾は解釈しない）", () => {
    const blocks = markdownToBlocks(
      "```ts\nconst a = 1;\n**not bold**\n```",
    );
    expect(blocks).toHaveLength(1);
    const block = blocks[0] as Block;
    expect(block.type).toBe("codeBlock");
    // 別名 ts は、エディタが描けるキー typescript に読み替える
    expect((block.props as Record<string, unknown>).language).toBe("typescript");
    const content = block.content as Array<Record<string, unknown>>;
    expect(content[0].text).toBe("const a = 1;\n**not bold**");
    expect(content[0].styles).toEqual({});
  });

  it("テーブルを table ブロックに変換する", () => {
    const md = "| a | b |\n|---|---|\n| 1 | 2 |";
    const blocks = markdownToBlocks(md);
    expect(blocks).toHaveLength(1);
    const block = blocks[0] as Block;
    expect(block.type).toBe("table");
    // エディタが保存するのと同じ完全な形（表の props・列幅・セルは tableCell）
    expect(block.props).toEqual({ textColor: "default" });
    const content = block.content as { columnWidths: unknown[]; rows: Array<{ cells: Array<{ content: unknown[] }> }> };
    expect(content.columnWidths).toEqual([null, null]);
    expect(content.rows).toHaveLength(2);
    expect(content.rows[0].cells[0]).toEqual(cell(text("a")));
    expect(textOf(content.rows[0].cells[0].content)).toBe("a");
    expect(textOf(content.rows[0].cells[1].content)).toBe("b");
    expect(textOf(content.rows[1].cells[0].content)).toBe("1");
    expect(textOf(content.rows[1].cells[1].content)).toBe("2");
  });

  it("空の Markdown からは空 paragraph 1件を返す", () => {
    const blocks = markdownToBlocks("");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("paragraph");
    expect(textOf(blocks[0].content)).toBe("");
  });
});

describe("parseInlineContent", () => {
  it("太字を bold スタイルとして解釈する", () => {
    const result = parseInlineContent("**bold text**");
    expect(result).toEqual([
      { type: "text", text: "bold text", styles: { bold: true } },
    ]);
  });

  it("斜体を italic スタイルとして解釈する", () => {
    const result = parseInlineContent("*italic text*");
    expect(result).toEqual([
      { type: "text", text: "italic text", styles: { italic: true } },
    ]);
  });

  it("インラインコードを code スタイルとして解釈する", () => {
    const result = parseInlineContent("`code`");
    expect(result).toEqual([
      { type: "text", text: "code", styles: { code: true } },
    ]);
  });

  it("リンクを link ノードとして解釈する", () => {
    const result = parseInlineContent("[label](https://example.com)");
    expect(result).toEqual([
      {
        type: "link",
        href: "https://example.com",
        content: [{ type: "text", text: "label", styles: {} }],
      },
    ]);
  });

  it("装飾が混在するテキストを複数ノードに分解する", () => {
    const result = parseInlineContent("plain **bold** and `code` end");
    expect(textOf(result)).toBe("plain bold and code end");
    expect(result.some((r) => (r as any).styles?.bold)).toBe(true);
    expect(result.some((r) => (r as any).styles?.code)).toBe(true);
  });
});

/** ブロック ID は毎回ランダムなので伏せて比べる */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "id")
        .map(([key, v]) => [key, withoutIds(v)]),
    );
  }
  return value;
}

const text = (t: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: t, styles });
const math = (latex: string) => ({ type: "inlineMath", props: { latex } });
/** 表のセル（エディタが保存するのと同じ完全な形） */
const cell = (...content: unknown[]) => ({
  type: "tableCell",
  content,
  props: { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left" },
});
const hasInlineMath = (content: unknown) =>
  Array.isArray(content) && content.some((c) => (c as Record<string, unknown>).type === "inlineMath");

// <sup> / <sub> の中の \[ \] \( \) と、数式の区切りが絡むケース。アプリの取り込みと
// 同じものだけを数式として拾う（区切りがタグの境目をまたぐ 4 つと、前から通っている 4 つ）
const SCRIPT_DELIMITER_CASES = [
  "<sup>\\\\(</sup> と \\( y \\)",
  "A<sup>\\[</sup> 本文 <sup>\\]</sup>B",
  "<sup>\\(</sup> 文 \\) 後ろ",
  "\\( x <sup>\\)</sup> 後ろ",
  "水<sup>\\[1\\]</sup>",
  "| a<sup>\\[1\\]</sup> | <sub>\\(2\\)</sub> |\n|---|---|\n| <sup>\\[</sup> | \\( z \\) |",
  "e<sup>$x$</sup>",
  "\\[ E=mc^2 \\] と 文献<sup>\\[1\\]</sup>",
  "<sup>a|\\[1\\]</sup> と \\( y \\)",
];

describe("数式", () => {
  it("$…$ と \\(…\\) をインライン数式にする", () => {
    expect(parseInlineContent("式 $x^2 + y^2$ と \\(a_1\\) を使う")).toEqual([
      text("式 "),
      math("x^2 + y^2"),
      text(" と "),
      math("a_1"),
      text(" を使う"),
    ]);
  });

  it("金額・価格帯や、内側に空白のある $ は数式にしない", () => {
    for (const src of [
      "価格は $100 から $200 に上がった",
      "1 kg あたり $50-$75 で買える",
      "($5/$10)",
      "US$50-$75",
      "$ x $ と $y $",
      "\\$5 と \\$6",
    ]) {
      const content = parseInlineContent(src);
      expect(hasInlineMath(content)).toBe(false);
      expect(textOf(content)).toBe(src);
    }
  });

  it("式の中の * や _ を強調として拾わない", () => {
    expect(parseInlineContent("$a*b*c$ と $x_1 * y_2$")).toEqual([
      math("a*b*c"),
      text(" と "),
      math("x_1 * y_2"),
    ]);
  });

  it("インライン数式は 200 字まで（それより長いものは文字のまま）", () => {
    expect(hasInlineMath(parseInlineContent(`$${"a".repeat(200)}$`))).toBe(true);
    expect(hasInlineMath(parseInlineContent(`$${"a".repeat(201)}$`))).toBe(false);
  });

  it("行に単独の $$ … $$ を数式ブロックにする（get_note が書く形）", () => {
    const blocks = markdownToBlocks("前の段落\n\n$$ E = mc^2 $$\n\n後の段落");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "math", "paragraph"]);
    expect(blocks[1]).toEqual({
      id: expect.any(String),
      type: "math",
      props: { latex: "E = mc^2" },
      children: [],
    });
  });

  it("複数行の $$ … $$ と \\[ … \\] は、段落に続けて書かれていても数式ブロックにする", () => {
    const blocks = markdownToBlocks(
      [
        "定義は次のとおり。",
        "$$",
        "S = -\\frac{\\Delta V}{\\Delta T}",
        "$$",
        "ここで ΔV は電圧差。",
        "\\[",
        "a = 1 \\\\",
        "b = 2",
        "\\]",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "math", "paragraph", "math"]);
    expect(textOf(blocks[0].content)).toBe("定義は次のとおり。");
    expect(blocks[1].props).toEqual({ latex: "S = -\\frac{\\Delta V}{\\Delta T}" });
    expect(textOf(blocks[2].content)).toBe("ここで ΔV は電圧差。");
    // 式の中の改行（行列の \\ など）はそのまま残す
    expect(blocks[3].props).toEqual({ latex: "a = 1 \\\\\nb = 2" });
  });

  it("文中・見出し・箇条書き・表のセルの $$ … $$ は行を割らずにインライン数式にする", () => {
    const blocks = markdownToBlocks(
      [
        "エネルギーは $$E = mc^2$$ で与えられる。",
        "",
        "## 式 $$x$$",
        "",
        "- 項目 $$y$$",
        "",
        "| a | $$z$$ |",
        "|---|---|",
        "| 1 | 2 |",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "heading", "bulletListItem", "table"]);
    expect(blocks[0].content).toEqual([text("エネルギーは "), math("E = mc^2"), text(" で与えられる。")]);
    expect(blocks[1].content).toEqual([text("式 "), math("x")]);
    expect(blocks[2].content).toEqual([text("項目 "), math("y")]);
    const rows = (blocks[3].content as { rows: Array<{ cells: unknown[][] }> }).rows;
    expect(rows[0].cells[1]).toEqual(cell(math("z")));
  });

  it("コードの中の $ は数式にしない", () => {
    const blocks = markdownToBlocks("`$x$` は数式ではない\n\n```latex\n$$ E = mc^2 $$\n$y$\n```");
    expect(blocks[0].content).toEqual([text("$x$", { code: true }), text(" は数式ではない")]);
    expect(blocks[1]).toMatchObject({
      type: "codeBlock",
      content: [text("$$ E = mc^2 $$\n$y$")],
    });
  });

  it("閉じていないフェンスの中身も、拾った数式を元の表記に戻して残す", () => {
    const blocks = markdownToBlocks("```\n$$\nx\n$$\n\\(y\\)");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: "codeBlock", content: [text("$$\nx\n$$\n\\(y\\)")] });
  });

  it("本文に私用領域の文字（アイコンフォント由来など）があっても、数式の目印と取り違えない", () => {
    const pua = `${String.fromCharCode(0xe000)}0${String.fromCharCode(0xe001)}`;
    expect(parseInlineContent(`$a$ と ${pua}`)).toEqual([math("a"), text(` と ${pua}`)]);
  });

  it("アプリの Markdown 取り込み（stashMath）と同じものを数式として拾う", () => {
    for (const src of [
      "式 $x^2$ と $$ E = mc^2 $$ と \\[ a \\] と \\( b \\)",
      "$x$-軸と $y$、$n$個",
      "価格は $100 から $200、$50–$75、($5/$10)",
      "`$code$` と ```\n$$ fenced $$\n``` と ~~~\n$t$\n~~~ の外の $out$",
      "$$\n\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}\n$$",
      "空の $$ $$ と $ $ と \\( \\)",
      `長い $${"a".repeat(201)}$ と短い $b$`,
      "\\$5 と a$b$ と $c$d",
      ...SCRIPT_DELIMITER_CASES,
    ]) {
      const mine = stashMathAndScripts(src)
        .stash.filter((e) => e.kind === "math")
        .map((e) => (e.kind === "math" ? { latex: e.latex, display: e.display } : null));
      expect(mine, src).toEqual(stashMath(src).math);
    }
  });
});

describe("上付き・下付き", () => {
  it("<sup> / <sub> を上付き・下付きの書式にする", () => {
    expect(parseInlineContent("10<sup>5</sup> Pa と H<sub>2</sub>O")).toEqual([
      text("10"),
      text("5", { superscript: true }),
      text(" Pa と H"),
      text("2", { subscript: true }),
      text("O"),
    ]);
  });

  it("タグの中の、書き出し側のエスケープを戻す（\\[1\\] は数式にしない）", () => {
    expect(
      parseInlineContent("p<sup>\\*</sup> と q<sup>\\*</sup>、文献<sup>\\[1\\]</sup>、<sub>a&lt;b &amp; c</sub>"),
    ).toEqual([
      text("p"),
      text("*", { superscript: true }),
      text(" と q"),
      text("*", { superscript: true }),
      text("、文献"),
      text("[1]", { superscript: true }),
      text("、"),
      text("a<b & c", { subscript: true }),
    ]);
  });

  it("タグの中の * は、外の * と組になって斜体を作らない", () => {
    expect(parseInlineContent("p* と q<sup>\\*</sup>")).toEqual([
      text("p* と q"),
      text("*", { superscript: true }),
    ]);
  });

  it("太字・斜体・リンクの中の上付き・下付きも書式にする", () => {
    expect(parseInlineContent("**10<sup>5</sup> Pa** と *x<sub>i</sub>*")).toEqual([
      text("10", { bold: true }),
      text("5", { bold: true, superscript: true }),
      text(" Pa", { bold: true }),
      text(" と "),
      text("x", { italic: true }),
      text("i", { italic: true, subscript: true }),
    ]);
    expect(parseInlineContent("[H<sub>2</sub>O](https://example.com)")).toEqual([
      {
        type: "link",
        href: "https://example.com",
        content: [text("H"), text("2", { subscript: true }), text("O")],
      },
    ]);
  });

  it("リンクの中の数式は、inlineMath を置けないので元の表記の文字で残す", () => {
    expect(parseInlineContent("[式 $x$ の説明](https://example.com)")).toEqual([
      { type: "link", href: "https://example.com", content: [text("式 $x$ の説明")] },
    ]);
  });

  it("コードの中・行をまたぐ・表の区切りを含むタグは文字のまま残す", () => {
    expect(parseInlineContent("`<sup>x</sup>`")).toEqual([text("<sup>x</sup>", { code: true })]);
    expect(parseInlineContent("<sup>a|b</sup>")).toEqual([text("<sup>a|b</sup>")]);
    expect(markdownToBlocks("<sup>a\nb</sup>")[0].content).toEqual([text("<sup>a b</sup>")]);
  });
});

describe("タグの中の \\[ \\] \\( \\) と数式の区切り", () => {
  it("区切りの片方がタグの中にあっても、タグの境目をまたいだ数式を作らない", () => {
    expect(parseInlineContent("<sup>\\\\(</sup> と \\( y \\)")).toEqual([
      text("\\(", { superscript: true }),
      text(" と "),
      math("y"),
    ]);
    expect(parseInlineContent("A<sup>\\[</sup> 本文 <sup>\\]</sup>B")).toEqual([
      text("A"),
      text("[", { superscript: true }),
      text(" 本文 "),
      text("]", { superscript: true }),
      text("B"),
    ]);
    expect(parseInlineContent("<sup>\\(</sup> 文 \\) 後ろ")).toEqual([
      text("\\(", { superscript: true }),
      text(" 文 \\) 後ろ"),
    ]);
    expect(parseInlineContent("\\( x <sup>\\)</sup> 後ろ")).toEqual([
      text("\\( x "),
      text("\\)", { superscript: true }),
      text(" 後ろ"),
    ]);
  });

  it("タグの中で閉じている \\[1\\] は上付きの文字、タグの中の $…$ は数式のまま", () => {
    expect(parseInlineContent("水<sup>\\[1\\]</sup>")).toEqual([text("水"), text("[1]", { superscript: true })]);
    expect(parseInlineContent("e<sup>$x$</sup>")).toEqual([text("e"), math("x")]);
    expect(parseInlineContent("\\[ E=mc^2 \\] と 文献<sup>\\[1\\]</sup>")).toEqual([
      math("E=mc^2"),
      text(" と 文献"),
      text("[1]", { superscript: true }),
    ]);
  });

  it("表のセルの中でも同じ", () => {
    const [table] = markdownToBlocks(
      "| a<sup>\\[1\\]</sup> | <sub>\\(2\\)</sub> |\n|---|---|\n| <sup>\\[</sup> | \\( z \\) |",
    );
    expect(table.content).toEqual({
      type: "tableContent",
      columnWidths: [null, null],
      rows: [
        { cells: [cell(text("a"), text("[1]", { superscript: true })), cell(text("\\(2\\)", { subscript: true }))] },
        { cells: [cell(text("[", { superscript: true })), cell(math("z"))] },
      ],
    });
  });

  it("行に単独のブロック数式は、隣の行に上付きの \\[1\\] があっても数式ブロックになる", () => {
    const blocks = markdownToBlocks("文献<sup>\\[1\\]</sup>\n\\[ E=mc^2 \\]\n続き<sup>\\]</sup>");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "math", "paragraph"]);
    expect(blocks[1].props).toEqual({ latex: "E=mc^2" });
    expect(blocks[2].content).toEqual([text("続き"), text("]", { superscript: true })]);
  });

  it("| を含むタグは上付きにしないが、中の \\[ \\] も数式にしない", () => {
    expect(parseInlineContent("<sup>a|\\[1\\]</sup> と \\( y \\)")).toEqual([
      text("<sup>a|\\[1\\]</sup> と "),
      math("y"),
    ]);
  });

  it("守りの目印と同じ文字が本文にあれば、その文字を消さない", () => {
    const guard = String.fromCharCode(0xfdef);
    expect(parseInlineContent(`${guard}<sup>\\[1\\]</sup> と \\( y \\)`)).toEqual([
      text(guard),
      text("[1]", { superscript: true }),
      text(" と "),
      math("y"),
    ]);
  });
});

describe("get_note の表記を読み戻す", () => {
  it("note-text.ts が書いた Markdown から、元のブロックに戻る", () => {
    const original: Block[] = [
      {
        id: "h",
        type: "heading",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level: 2 },
        content: [text("H"), text("2", { subscript: true }), text("O の生成")],
        children: [],
      },
      {
        id: "p",
        type: "paragraph",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
        content: [
          text("圧力 10"),
          text("5", { superscript: true }),
          text(" Pa、式 "),
          math("E = mc^2"),
          text("、文献"),
          text("[1]", { superscript: true }),
          text("。p"),
          text("*", { superscript: true }),
          text(" と a"),
          text("<b & c>", { subscript: true }),
        ],
        children: [],
      },
      { id: "m", type: "math", props: { latex: "\\int_0^1 x\\,dx = \\frac{1}{2}" }, children: [] },
      {
        id: "li",
        type: "bulletListItem",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
        content: [text("温度 T"), text("c", { subscript: true }), text(" は "), math("T_c"), text(" と同じ")],
        children: [],
      },
      {
        id: "t",
        type: "table",
        props: { textColor: "default" },
        content: {
          type: "tableContent",
          columnWidths: [null, null],
          rows: [
            { cells: [cell(text("a")), cell(text("b"))] },
            { cells: [cell(text("x"), text("2", { superscript: true })), cell(math("\\alpha"))] },
          ],
        },
        children: [],
      },
      {
        id: "c",
        type: "codeBlock",
        props: { language: "latex" },
        content: [text("$$ E $$ と <sup>x</sup>")],
        children: [],
      },
    ];
    const md = blocksToMarkdown(original);
    expect(withoutIds(markdownToBlocks(md))).toEqual(withoutIds(original));
  });
});

describe("本文に目印の文字があるとき", () => {
  const O = "\uFDD0";
  const C = "\uFDD1";

  it("取り除き、別の数式に化けさせない", () => {
    const [block] = markdownToBlocks(`$x$ と ${O}0${C}`);
    expect(block.content).toEqual([
      { type: "inlineMath", props: { latex: "x" } },
      { type: "text", text: " と 0", styles: {} },
    ]);
  });

  it("入れ子や繰り返しに書いても、膨らまず、止まらない", () => {
    const nested = [
      "<sup>a</sup>",
      ...Array.from({ length: 60 }, (_, i) => `<sup>${O}${i}${C}${O}${i}${C}</sup>`),
    ].join("\n");
    const repeated = `$$${"x".repeat(6000)}$$\n\ntext ${`${O}0${C}`.repeat(1000)}`;
    const start = performance.now();
    expect(JSON.stringify(markdownToBlocks(nested)).length).toBeLessThan(20_000);
    expect(JSON.stringify(markdownToBlocks(repeated)).length).toBeLessThan(20_000);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

// ── save.mjs との突き合わせ ──

const SAVE_MJS = fileURLToPath(
  new URL("../../scripts/claude-code-skill/save-to-graphium/save.mjs", import.meta.url),
);

/** save.mjs を実際に動かし、書き込まれたノートのブロックを返す（書き込み先は一時ディレクトリ） */
function blocksFromSaveMjs(body: string): unknown {
  const dir = mkdtempSync(join(tmpdir(), "graphium-save-mjs-"));
  try {
    const out = execFileSync(process.execPath, [SAVE_MJS], {
      input: JSON.stringify({ title: "t", body }),
      env: { ...process.env, GRAPHIUM_NOTES_DIR: dir },
      encoding: "utf8",
    });
    const { filePath } = JSON.parse(out) as { filePath: string };
    return JSON.parse(readFileSync(filePath, "utf8")).pages[0].blocks;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("save.mjs と同じブロックを出す", () => {
  const fixtures: Record<string, string> = {
    空: "",
    従来の記法: [
      "# 見出し",
      "本文と **強調** と *斜体* と `code` と [リンク](https://example.com)。",
      "続きの行",
      "",
      "- 箇条書き",
      "1. 番号付き",
      "",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "```ts",
      "const a = 1;",
      "```",
    ].join("\n"),
    見出しの空白: ["#  題   その 2  ", "##\t題", "#   ", "# ", "#題", "#### 四段目", `### a${" ".repeat(50_000)}b`].join("\n"),
    本文にある目印の文字: "$x$ \uFDD00\uFDD1 <sup>\uFDD00\uFDD1</sup> `c` \uFDD20\uFDD3",
    閉じない記号: [
      "[a [b](https://example.com) [c]( [d]() [](x) [e](f",
      "\\[ x \\( y \\) \\[ $z$ \\] \\[w\\] \\(",
      "[".repeat(20_000),
      "[a](".repeat(10_000),
      "\\[".repeat(10_000),
    ].join("\n\n"),
    引用: [
      "本文",
      "> 引用の $x$ と **強調** と 10<sup>5</sup>",
      "> 続き",
      ">",
      "> > 入れ子",
      "> - 項目",
      ">100 K と",
      ">=5",
      "",
      "> $$E$$",
    ].join("\n"),
    数式: [
      "式 $x^2$ と \\(a_1\\)、行の中の $$E$$。",
      "定義:",
      "$$",
      "S = -\\frac{\\Delta V}{\\Delta T}",
      "$$",
      "\\[ a^2 + b^2 = c^2 \\]",
      "",
      "## 見出しの $y$",
      "- 項目 $$z$$",
      "",
      "| 式 | 値 |",
      "|---|---|",
      "| $\\alpha$ | $$\\beta$$ |",
    ].join("\n"),
    金額とコード: [
      "価格は $100 から $200、$50-$75、($5/$10)、US$50-$75、\\$5。",
      "`$x$` と",
      "```latex",
      "$$ E = mc^2 $$",
      "```",
      "~~~",
      "$t$",
      "~~~",
      `ちょうど 200 字 $${"a".repeat(200)}$ と 201 字 $${"b".repeat(201)}$`,
    ].join("\n"),
    上付き下付き: [
      "10<sup>5</sup> Pa と H<sub>2</sub>O、文献<sup>\\[1\\]</sup>、p<sup>\\*</sup> と q<sup>\\*</sup>。",
      "**太字の 10<sup>5</sup>** と *x<sub>i</sub>* と [H<sub>2</sub>O](https://example.com) と [式 $x$](https://example.com)。",
      "<sub>a&lt;b &amp; c</sub> と <SUP class=\"x\">大文字</SUP> と <sup>a|b</sup> と `<sup>x</sup>`",
      "<sup>行を",
      "またぐ</sup>",
      "",
      "| <sup>1</sup> | H<sub>2</sub> |",
      "|---|---|",
    ].join("\n"),
    タグと数式の区切り: [...SCRIPT_DELIMITER_CASES, `${String.fromCharCode(0xfdef)}<sup>\\[1\\]</sup> と \\( y \\)`].join("\n\n"),
    // save.mjs の言語名の表が code-language.ts とずれたら、ここで落ちる
    コードの言語名: ["bash","sh","zsh","shell","console","shell-session","fish","env","dockerfile","js","ts","tsx","yml","py","md","tex","htm","svg","golang","c++","c#","objc","JSON"," Bash","text","shellscript","mermaid","nosuch"]
      .concat(Object.values(CODE_LANGUAGES).flat())
      .map((l) => "```" + l + "\nx\n```")
      .join("\n\n"),
    閉じていないフェンス: "本文\n```\n$$\nx\n$$\n<sup>y</sup>",
    私用領域の文字: `$a$ と ${String.fromCharCode(0xe000)}0${String.fromCharCode(0xe001)} と <sup>b</sup>`,
    改行コード: "a $x$\r\n$$\r\ny\r\n$$\r\nb",
  };

  for (const [name, body] of Object.entries(fixtures)) {
    it(name, () => {
      expect(withoutIds(blocksFromSaveMjs(body))).toEqual(withoutIds(markdownToBlocks(body)));
    });
  }
});

describe("mermaid のコードフェンスは diagram ブロックになる", () => {
  it("言語が mermaid のフェンスだけ diagram。ほかの言語は従来どおり codeBlock", () => {
    const blocks = markdownToBlocks("```mermaid\nflowchart TD\n  A --> B\n```\n\n```js\nconst a = 1;\n```");
    expect(blocks[0]).toMatchObject({ type: "diagram", props: { source: "flowchart TD\n  A --> B", kind: "mermaid" } });
    expect(blocks[1]).toMatchObject({ type: "codeBlock" });
  });

  it("diagram → Markdown（get_note）→ diagram で文が変わらない", () => {
    const source = "flowchart TD\n  A[開始] --> B{条件}\n  B -->|はい| C[完了]\n\n  C --> A";
    const md = blocksToMarkdown([{ id: "d", type: "diagram", props: { source, kind: "mermaid" }, children: [] }]);
    const back = markdownToBlocks(md);
    expect(back).toHaveLength(1);
    expect((back[0].props as Record<string, unknown>).source).toBe(source);
  });
});

describe("長い並びで固まらないように直した読み方も、save.mjs と同じブロックを出す", () => {
  const parts = ["#", "##", " ", "\u3000", "a", "[", "]", "(", ")", "](", "\\[", "\\]", "\\(", "\\)", "$", "*", "`", "\n", "- "];
  let seed = 3;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const bodies = Array.from({ length: 30 }, () =>
    Array.from({ length: 20 }, () =>
      (rand(2) ? "# " : "") + Array.from({ length: 1 + rand(12) }, () => parts[rand(parts.length)]).join(""),
    ).join("\n\n"),
  );

  it("記号をでたらめに並べた本文", () => {
    for (const body of bodies) {
      expect(withoutIds(blocksFromSaveMjs(body)), JSON.stringify(body)).toEqual(withoutIds(markdownToBlocks(body)));
    }
  }, 60_000);
});
