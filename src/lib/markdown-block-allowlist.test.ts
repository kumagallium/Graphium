// 外から来た中身から作ったブロック（JSON の形）の絞り込み:
// 標準の型のブロック・行内の要素・文字の書式だけが残り、利用者の記録を指す値を持つものは残らないこと
import { describe, expect, it } from "vitest";
import {
  FOREIGN_DROPPED_INLINE_TYPES,
  FOREIGN_DROPPED_MARK_TYPES,
  FOREIGN_INLINE_TYPES,
  FOREIGN_MARK_TYPES,
  keepForeignBlocks,
  keepMarkdownBlocks,
} from "./markdown-block-allowlist";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const para = (content: unknown, children: unknown[] = []) => ({ id: "p", type: "paragraph", props: {}, content, children });
const inlineImage = { type: "inlineImage", props: { fileId: "FILE1", name: "図", width: 0 } };

describe("keepForeignBlocks: 行内の要素と文字の書式", () => {
  it("標準の書式は残し、ラベルの書式・表の行の印は外す（文字は残す）", () => {
    const styles = {
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      code: true,
      textColor: "red",
      backgroundColor: "blue",
      superscript: true,
      subscript: true,
      inlineMaterial: "ENTITY1",
      inlineTool: "ENTITY2",
      inlineAttribute: "ENTITY3@ENTITY1",
      inlineOutput: "ENTITY4",
      tableRowIdentity: "ROW1",
      unknownStyle: "x",
    };
    const [out] = keepForeignBlocks([para([text("文", styles)])]);
    expect(out.content).toEqual([
      text("文", {
        bold: true,
        italic: true,
        underline: true,
        strike: true,
        code: true,
        textColor: "red",
        backgroundColor: "blue",
        superscript: true,
        subscript: true,
      }),
    ]);
  });

  it("セルの中の画像は外す。改行と文中の数式は残す", () => {
    const math = { type: "inlineMath", props: { latex: "x^2" } };
    const [out] = keepForeignBlocks([para([text("前"), inlineImage, math, text("後")])]);
    expect(out.content).toEqual([text("前"), math, text("後")]);
  });

  it("文字の書式として書いたリンク（styles.link）は読まない。リンクは、リンクの要素だけ", () => {
    // BlockNote のリンクは行内の要素。書式の欄に書いた行き先は、行き先の確かめ（safe-href）を通らない
    const [out] = keepForeignBlocks([para([text("文", { bold: true, link: "javascript:alert(1)" })])]);
    expect(out.content).toEqual([text("文", { bold: true })]);
  });

  it("リンクは残し、その中も同じ規則で絞る", () => {
    const link = { type: "link", href: "https://example.com", content: [text("リンク", { inlineMaterial: "E", bold: true }), inlineImage] };
    const [out] = keepForeignBlocks([para([link])]);
    expect(out.content).toEqual([{ type: "link", href: "https://example.com", content: [text("リンク", { bold: true })] }]);
  });

  it("書式が壊れた形でも落ちない（書式なしにする）。知らない形の要素は外す", () => {
    const [out] = keepForeignBlocks([
      para([{ type: "text", text: "a", styles: null }, { type: "text", text: "b", styles: ["bold"] }, null, 3, "素の文字", { type: "mention" }]),
    ]);
    expect(out.content).toEqual([text("a"), text("b"), "素の文字"]);
  });

  it("表のセルの中も同じ規則で絞る（表の形は変えない）", () => {
    const cell = (content: unknown[]) => ({ type: "tableCell", content, props: { colspan: 1 } });
    const table = {
      id: "t",
      type: "table",
      props: {},
      content: {
        type: "tableContent",
        columnWidths: [null, null],
        headerRows: 1,
        rows: [{ cells: [cell([text("見出し", { tableRowIdentity: "ROW1" })]), [text("素のセル", { inlineTool: "E" })]] }, { cells: [cell([inlineImage, text("値")])] }],
      },
      children: [],
    };
    const [out] = keepForeignBlocks([table]);
    expect(out.content).toEqual({
      type: "tableContent",
      columnWidths: [null, null],
      headerRows: 1,
      rows: [{ cells: [cell([text("見出し")]), [text("素のセル")]] }, { cells: [cell([text("値")])] }],
    });
  });

  it("子のブロックの中も同じ規則で絞る", () => {
    const [out] = keepForeignBlocks([para([text("親")], [para([text("子", { inlineOutput: "E" }), inlineImage])])]);
    expect(out.children[0].content).toEqual([text("子")]);
  });

  it("中身を持たないブロック（区切り線など）と、文字列の中身はそのまま", () => {
    const divider = { id: "d", type: "divider", props: {}, children: [] };
    const code = { id: "c", type: "codeBlock", props: { language: "js" }, content: "const a = 1;", children: [] };
    expect(keepForeignBlocks([divider, code])).toEqual([divider, code]);
  });

  it("受け取ったブロックは書き換えない", () => {
    const input = [para([text("文", { inlineMaterial: "E" }), inlineImage])];
    const before = JSON.stringify(input);
    keepForeignBlocks(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe("keepForeignBlocks: ブロックの型", () => {
  it("標準でない型は、文字があれば段落にして残し、無ければ子だけを残す（keepMarkdownBlocks と同じ）", () => {
    const blocks = [
      { id: "m", type: "mcpApp", props: { server: "s" }, children: [para([text("子")])] },
      { id: "s", type: "step", props: {}, content: [text("手順", { inlineMaterial: "E" })], children: [] },
      { id: "h", type: "heading", props: { level: 2 }, content: [text("見出し")], children: [] },
    ];
    const out = keepForeignBlocks(blocks);
    expect(out.map((b) => b.type)).toEqual(["paragraph", "paragraph", "heading"]);
    expect(out[0].content).toEqual([text("子")]);
    expect(out[1]).toEqual({ id: "s", type: "paragraph", props: {}, content: [text("手順")], children: [] });
    expect(keepMarkdownBlocks(blocks).map((b) => b.type)).toEqual(["paragraph", "paragraph", "heading"]);
  });

  it("ブロックでないものは捨てる", () => {
    expect(keepForeignBlocks([null, 1, "x", para([text("文")])] as any[]).map((b) => b.type)).toEqual(["paragraph"]);
    expect(keepForeignBlocks(undefined as any)).toEqual([]);
  });
});

describe("残す型と残さない型の一覧", () => {
  it("同じ名前が両方に入っていない", () => {
    for (const name of FOREIGN_INLINE_TYPES) expect(FOREIGN_DROPPED_INLINE_TYPES.has(name), name).toBe(false);
    for (const name of FOREIGN_MARK_TYPES) expect(FOREIGN_DROPPED_MARK_TYPES.has(name), name).toBe(false);
  });
});
