// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { answerInsertRoute, prepareAnswerHtmlBlocks, swapHtmlCodeBlocks } from "./answer-html-blocks";
import { BlockNoteEditor } from "@blocknote/core";
import { parseMarkdownToBlocksWithMath } from "../../features/math/markdown-math";
import { extractLabelMarkersFromBlocks } from "../../features/ai-assistant/label-markers";

const NAMED = '<script type="application/json" id="graphium-block">{"name":"換算表"}</script><p>x</p>';
const PLAIN = "<p>plain</p>";
const md = ["前の文", "```html", NAMED, "```", "間の文", "```html", PLAIN, "```", "後の文"].join("\n");

const code = (text: string, language = "html") => ({
  type: "codeBlock",
  props: { language },
  content: [{ type: "text", text, styles: {} }],
  children: [],
});
const para = (text: string) => ({ type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });

describe("回答の ```html をブロックにする", () => {
  it("書き置きあり → カスタムブロック（素材に保存）、なし → HTML プレビュー。前後の文章はそのまま", async () => {
    const upload = vi.fn(async () => ({ fileId: "f1" }));
    const prepared = await prepareAnswerHtmlBlocks(md, upload as any);
    expect(upload).toHaveBeenCalledTimes(1);
    const out = swapHtmlCodeBlocks([para("前の文"), code(NAMED + "\n"), para("間の文"), code(PLAIN), para("後の文")], prepared);
    expect(out.map((b) => b.type)).toEqual(["paragraph", "mcpApp", "paragraph", "htmlPreview", "paragraph"]);
    expect(out[1].props).toMatchObject({ source: "html", htmlFileId: "f1", tool: "換算表" });
    expect(out[3].props.source).toBe(PLAIN);
    expect(out[0]).toEqual(para("前の文"));
  });

  it("入れ子の中のコードブロックも置き換える。html 以外の言語は触らない", async () => {
    const prepared = await prepareAnswerHtmlBlocks(md, (async () => ({ fileId: "f1" })) as any);
    const nested = { ...para("li"), children: [code(PLAIN)] };
    const js = code(PLAIN, "js");
    const out = swapHtmlCodeBlocks([nested, js], prepared);
    expect(out[0].children[0].type).toBe("htmlPreview");
    expect(out[1]).toBe(js);
  });

  it("素材の保存口が無い・保存に失敗したカスタムブロック用の HTML は、コードのまま（プレビュー用は変換される）", async () => {
    for (const upload of [undefined, (async () => { throw new Error("x"); }) as any]) {
      const prepared = await prepareAnswerHtmlBlocks(md, upload);
      const named = code(NAMED);
      const out = swapHtmlCodeBlocks([named, code(PLAIN)], prepared);
      expect(out[0]).toBe(named);
      expect(out[1].type).toBe("htmlPreview");
    }
  });

  it("html の無い回答は何もしない。置き換えたブロックはラベル抽出を通っても壊れない", async () => {
    const empty = await prepareAnswerHtmlBlocks("ただの文", undefined);
    const blocks = [para("a")];
    expect(swapHtmlCodeBlocks(blocks, empty)).toBe(blocks);
    const prepared = await prepareAnswerHtmlBlocks(md, (async () => ({ fileId: "f1" })) as any);
    const swapped = swapHtmlCodeBlocks([code(NAMED), code(PLAIN)], prepared);
    expect(extractLabelMarkersFromBlocks(swapped).blocks.map((b) => b.type)).toEqual(["mcpApp", "htmlPreview"]);
  });
});

describe("入れ方の判定 answerInsertRoute", () => {
  it("ページ全体・見出し・ステップはブロックとして、ほかの種類は文字の追記、ブロックが無ければ入れない", () => {
    expect(answerInsertRoute(undefined, null)).toBe("blocks");
    expect(answerInsertRoute("", null)).toBe("blocks");
    expect(answerInsertRoute("b", "heading")).toBe("blocks");
    expect(answerInsertRoute("b", "step")).toBe("blocks");
    expect(answerInsertRoute("b", "paragraph")).toBe("text");
    expect(answerInsertRoute("b", "bulletListItem")).toBe("text");
    expect(answerInsertRoute("b", null)).toBe("none");
  });
  it("閉じていない囲みは準備しない（途中で切れた回答の断片をブロックにしない）", async () => {
    const prepared = await prepareAnswerHtmlBlocks("```html\n" + NAMED, (async () => ({ fileId: "f" })) as any);
    expect(prepared.size).toBe(0);
  });
});

describe("実際のパーサを通した ```html", () => {
  it("空行・&amp;・テンプレートリテラルを含む HTML でも、コードブロックがブロックに置き換わる", async () => {
    const html = [
      '<script type="application/json" id="graphium-block">{"name":"実パーサ"}</script>',
      "<p>a &amp; b</p>",
      "",
      "<script>const s = `x ${1 + 1} y`;</script>",
    ].join("\n");
    const markdown = "前の文\n\n```html\n" + html + "\n```\n\n後の文";
    const editor = BlockNoteEditor.create();
    const parsed = parseMarkdownToBlocksWithMath(editor, markdown);
    const prepared = await prepareAnswerHtmlBlocks(markdown, (async () => ({ fileId: "real" })) as any);
    const out = swapHtmlCodeBlocks(parsed, prepared);
    expect(out.map((b: any) => b.type)).toEqual(["paragraph", "mcpApp", "paragraph"]);
    expect(out[1].props).toMatchObject({ source: "html", htmlFileId: "real", tool: "実パーサ" });
  });
});
