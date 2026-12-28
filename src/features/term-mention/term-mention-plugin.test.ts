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

  it("全角の英数字で書いた語にも付く", () => {
    expect(marked([paragraph(text("Ｐｏｏｌｉｓｈを仕込む"))])).toEqual(["Ｐｏｏｌｉｓｈ"]);
  });

  it("1 段落を書き換えた後も、ほかの段落の印と「最初の 1 か所」が正しい", () => {
    const editor = BlockNoteEditor.create({
      initialContent: [paragraph(text("前置き")), paragraph(text("サワー種を足す")), paragraph(text("Poolish とサワー種"))] as any,
    });
    const compiled = compileTerms(TERMS);
    const read = () => {
      const doc = editor.prosemirrorState.doc;
      return buildTermDecorations(doc, compiled).find().map((d) => `${d.from}:${doc.textBetween(d.from, d.to)}`);
    };
    const before = read();
    expect(before.map((s) => s.split(":")[1])).toEqual(["サワー種", "Poolish"]);
    // 先頭の段落に語を足すと、最初の 1 か所が先頭へ移る（変わっていない段落は覚えた結果を使う）
    editor.updateBlock(editor.document[0], { content: "サワー種の前置き" });
    const after = read();
    expect(after.map((s) => s.split(":")[1])).toEqual(["サワー種", "Poolish"]);
    expect(after[0]).not.toBe(before[0]);
    // 語の一覧を作り直しても同じ結果になる（覚えた結果に頼らない）
    const doc = editor.prosemirrorState.doc;
    expect(
      buildTermDecorations(doc, compileTerms([...TERMS])).find().map((d) => `${d.from}:${doc.textBetween(d.from, d.to)}`),
    ).toEqual(after);
  });
});
