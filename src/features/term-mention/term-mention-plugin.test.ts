// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { compileTerms, type Term } from "./find-term-ranges";
import { buildTermDecorations } from "./term-mention-plugin";

const TERMS: Term[] = [
  { id: "sour", title: "サワー種" },
  { id: "poolish", title: "Poolish" },
];

const text = (t: string, styles = {}) => ({ type: "text", text: t, styles });
const paragraph = (...content: any[]) => ({ type: "paragraph", content });

/** 印の付いた文字を読み出す */
function marked(blocks: any[], terms: Term[] | null = TERMS): string[] {
  const doc = BlockNoteEditor.create({ initialContent: blocks }).prosemirrorState.doc;
  return buildTermDecorations(doc, terms ? compileTerms(terms) : null)
    .find()
    .map((d) => doc.textBetween(d.from, d.to));
}

describe("buildTermDecorations", () => {
  it("語に印が付く（書式が分かれていてもつなげて読む）", () => {
    expect(marked([paragraph(text("朝の Poo"), text("lish と", { bold: true }), text("サワー種"))])).toEqual([
      "Poolish",
      "サワー種",
    ]);
  });

  it("同じ語は 2 か所目に付かない（別のブロックでも）", () => {
    expect(marked([paragraph(text("サワー種とサワー種")), paragraph(text("サワー種"))])).toEqual(["サワー種"]);
  });

  it("リンク・青い文字・コードには付かず、後ろの普通の文字には付く", () => {
    const blocks = [
      paragraph(
        { type: "link", href: "https://example.com", content: [text("サワー種")] },
        text("@Poolish", { textColor: "blue" }),
        text("サワー種", { code: true }),
      ),
      paragraph(text("サワー種")),
    ];
    expect(marked(blocks)).toEqual(["サワー種"]);
  });

  it("コードブロックには付かない", () => {
    expect(marked([{ type: "codeBlock", content: "サワー種 Poolish" }])).toEqual([]);
  });

  it("表のセルの中にも付く", () => {
    const table = { type: "table", content: { type: "tableContent", rows: [{ cells: [[text("Poolish")], [text("x")]] }] } };
    expect(marked([table])).toEqual(["Poolish"]);
  });

  it("語が null なら空", () => {
    expect(marked([paragraph(text("サワー種"))], null)).toEqual([]);
  });
});
