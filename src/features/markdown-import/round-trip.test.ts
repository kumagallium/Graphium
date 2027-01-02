// @vitest-environment jsdom
//
// Markdown の取り込み・書き出しで内容が黙って変わらないことのテスト

import { describe, it, expect } from "vitest";
import { importMarkdownToGraphiumDoc } from "./import";
import { buildMarkdownFileContent, graphiumDocToMarkdown } from "../markdown-export/doc-to-markdown";
import type { GraphiumDocument } from "../../lib/document-types";

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const p = (text: string, styles: Record<string, unknown> = {}) => ({ type: "paragraph", props: {}, content: [t(text, styles)], children: [] });
const table = (rows: unknown[][][]) => ({
  type: "table",
  props: {},
  content: { type: "tableContent", headerRows: 1, rows: rows.map((cells) => ({ cells })) },
  children: [],
});
const makeDoc = (blocks: unknown[], title = "T") =>
  ({ version: 7, title, pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;

const upload = {
  resolveImage: async (path: string) => (path.includes("lost") || path.includes("前回") ? null : new File(["x"], path)),
  uploadImage: async (f: File) => `local-media://${f.name}`,
};

const importMd = async (md: string, options = {}, name = "x.md") =>
  (await importMarkdownToGraphiumDoc(new File([md], name), options)).doc.pages[0].blocks as any[];

const textOf = (content: any): string =>
  (content ?? []).map((c: any) => (c.type === "link" ? textOf(c.content) : (c.text ?? `$${c.props?.latex}$`))).join("");
const cellsOf = (block: any): string[][] => block.content.rows.map((r: any) => r.cells.map((c: any) => textOf(c.content ?? c)));
/** 画像は URL、表は "table"、その他は文字 */
const outline = (blocks: any[]): string[] =>
  blocks.flatMap((b) => [
    b.type === "image" ? b.props.url : b.type === "table" ? "table" : textOf(b.content),
    ...outline(b.children ?? []),
  ]);

async function roundTrip(blocks: unknown[], title = "T") {
  const markdown = await graphiumDocToMarkdown(makeDoc(blocks, title), { forExport: true });
  const file = buildMarkdownFileContent(title, markdown);
  return { file, blocks: await importMd(file, {}, `${title}.md`) };
}

describe("フォルダ取り込みの画像", () => {
  it("表のセル内の画像があっても後ろの画像はずれず、セル内の画像は表の直後に置く", async () => {
    const blocks = await importMd(
      "## 観察\n\n| 試料 | 写真 |\n| - | - |\n| A | ![](photo.png) |\n\n## XRD\n\n![](xrd.png)\n\n## SEM\n\n![](sem.png)\n",
      upload,
    );
    expect(outline(blocks)).toEqual([
      "観察", "table", "local-media://photo.png", "XRD", "local-media://xrd.png", "SEM", "local-media://sem.png",
    ]);
  });

  it("文中の画像は段落の直後に置き、同じ画像を 2 回書いても保つ", async () => {
    const blocks = await importMd("手順は ![[icon.png]] を参照。\n\n![](a.png)\n\n![](a.png)\n", upload);
    expect(outline(blocks)).toEqual([
      "手順は  を参照。", "local-media://icon.png", "local-media://a.png", "local-media://a.png",
    ]);
  });

  it("箇条書きの中の画像は項目の子にする", async () => {
    const blocks = await importMd("- 項目 ![](c.png)\n- 次\n", upload);
    expect(blocks.map((b) => b.type)).toEqual(["bulletListItem", "bulletListItem"]);
    expect(outline(blocks)).toEqual(["項目 ", "local-media://c.png", "次"]);
  });

  it("見つからない画像は元の書き方を残し、ほかの画像をずらさない", async () => {
    const blocks = await importMd("![[前回の条件]]\n\n![](old/lost.png)\n\n![](b.png)\n", upload);
    expect(outline(blocks)).toEqual(["![[前回の条件]]", "![](old/lost.png)", "local-media://b.png"]);
  });

  it("単体ファイルでも表内・文中の URL の画像が消えない", async () => {
    const blocks = await importMd("結果は ![sem](https://example.com/a.png) のとおり。図は ![](b.png)。\n");
    expect(outline(blocks)).toEqual(["結果は  のとおり。図は ![](b.png)。", "https://example.com/a.png"]);
  });
});

describe("表のセル内の改行", () => {
  it("書き出しは <br> にし、取り込みでセル内の改行に戻る", async () => {
    const { file, blocks } = await roundTrip([table([[[t("条件")], [t("結果")]], [[t("900 ℃\n12 h\n")], [t("a|b")]]])]);
    expect(file).toContain("900 ℃<br>12 h<br>");
    expect(file).not.toMatch(/\\\s+\|/);
    expect(cellsOf(blocks[0])[1][0]).toMatch(/^900 ℃\n12 h/);
    expect(cellsOf(blocks[0])[1][1]).toBe("a|b");
  });
});

describe("括弧を含むリンクの URL", () => {
  const href = "https://en.wikipedia.org/wiki/Mercury_(element)";

  it("書き出して取り込むと URL が変わらない", async () => {
    const link = { type: "link", href, content: [t("水銀")] };
    const { blocks } = await roundTrip([{ type: "paragraph", props: {}, content: [link], children: [] }]);
    expect(blocks[0].content[0].href).toBe(href);
  });

  it("数式の目印が URL や alt に残らず、行き先の外の数式は今までどおり", async () => {
    const blocks = await importMd(
      "[a](https://e.com/\\(1\\)) と <https://e.com/\\(2\\)> と https://e.com/\\(3\\) と \\(x\\)\n\n![$y$](https://e.com/p_\\(1\\).png)\n",
    );
    expect(JSON.stringify(blocks)).not.toContain("GW");
    expect(blocks[0].content[0].href).toBe("https://e.com/(1)");
    expect(blocks[0].content.filter((c: any) => c.type === "inlineMath").map((c: any) => c.props.latex)).toEqual(["x"]);
    expect(blocks[1].props.url).toBe("https://e.com/p_(1).png");
    expect(blocks[1].props.name).toBe("$y$");
  });
});

describe("本文の文字が往復で変わらない", () => {
  const texts = [
    "粒径 <10 µm> のものと <Tc> 以下、List<int>、a<b かつ c>d、<!-- x -->",
    "> 900 ℃ で分解",
    "# 見出しでない",
    "- 5 で割る",
    "+ 項",
    "* 注",
    "1. これは本文",
    "2) これも本文",
    "---",
    "p*q と r*s の積、_x_ と **太字でない**",
    "a\\*b* と <br> の文字",
  ];

  it.each(texts)("%s", async (text) => {
    const { blocks } = await roundTrip([p(text)]);
    expect(blocks.map((b) => b.type)).toEqual(["paragraph"]);
    expect(textOf(blocks[0].content)).toBe(text);
    expect(blocks[0].content.every((c: any) => Object.keys(c.styles ?? {}).length === 0)).toBe(true);
  });

  it("解釈されない書き方は変えない", async () => {
    const text = "5 < 7、-5 ℃、p*q、sample_A_1、$a_1 * b_2$、https://e.com/_a_";
    const md = await graphiumDocToMarkdown(makeDoc([p(text)]), { forExport: true });
    expect(md).toBe(text);
  });

  it("AI に渡す本文（forExport なし）は変えない", async () => {
    const doc = makeDoc([p("> <Tc> *a*"), table([[[t("a\nb")]]])]);
    const md = await graphiumDocToMarkdown(doc);
    expect(md).toContain("> <Tc> *a*");
    expect(md).not.toContain("<br>");
    expect(md).not.toContain("&lt;");
  });

  it("書き出した題の H1 は取り込みで重複しない。違う H1 は残す", async () => {
    const { blocks } = await roundTrip([p("本文")], "実験 *A* <1>");
    expect(outline(blocks)).toEqual(["本文"]);
    expect(outline(await importMd("# 別の題\n\n本文\n"))).toEqual(["別の題", "本文"]);
  });
});
