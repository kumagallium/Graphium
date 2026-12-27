// ブロックの基本の形の修理: 形の合っているものは変えず、型の違う値だけを直す
import { describe, expect, it } from "vitest";
import { repairBlockList, repairInlineList } from "./block-shape";

const text = (value: unknown) => ({ type: "text", text: value, styles: {} });
const paragraph = (id: unknown, content: unknown, children: unknown = []) => ({ id, type: "paragraph", props: { textColor: "default" }, content, children });
const cell = (content: unknown) => ({ type: "tableCell", content, props: { colspan: 1, rowspan: 1 } });
const table = (rows: unknown, extra: Record<string, unknown> = {}) => ({
  id: "t",
  type: "table",
  props: {},
  content: { type: "tableContent", columnWidths: [null, 120], headerRows: 1, rows, ...extra },
  children: [],
});

describe("repairBlockList", () => {
  it("形の合っているブロックは、同じ参照のまま返す", () => {
    const blocks = [
      paragraph("a", [text("x"), { type: "link", href: "https://example.com", content: [text("y")] }]),
      paragraph("b", [{ type: "mention", props: { noteId: "n", label: "L" } }], [paragraph("c", [])]),
      table([{ cells: [cell([text("h")]), cell([])] }, { cells: [[text("old")], [text("form")]] }]),
      // 中身を持たない種類（content が無い）と、知らない種類・知らない欄
      { id: "i", type: "image", props: { url: "u", previewWidth: 320, showPreview: true }, children: [] },
      { id: "z", type: "futureBlock", props: { a: "1" }, content: { type: "futureContent", rows: 5 }, extra: { any: [1, 2] }, children: [] },
    ];
    const frozen = JSON.stringify(blocks);
    expect(repairBlockList(blocks)).toBe(blocks);
    expect(JSON.stringify(blocks)).toBe(frozen);
  });

  it("保存前のメモリ上の文書（値が undefined の欄）は変えない", () => {
    const blocks = [
      { id: "a", type: "paragraph", props: { level: undefined }, content: [{ type: "text", text: "x", styles: { bold: undefined } }], children: [] },
      table([{ cells: [cell([text("h")])] }], { columnWidths: [undefined, undefined], headerCols: undefined }),
    ];
    const before = structuredClone(blocks);
    expect(repairBlockList(blocks)).toBe(blocks);
    expect(blocks).toStrictEqual(before);
  });

  it("オブジェクトでない要素を落とす（子も同じ）", () => {
    const blocks = [null, paragraph("a", [], [5, paragraph("b", []), "s"]), "x", [paragraph("no", [])]];
    const out = repairBlockList(blocks) as any[];
    expect(out.map((b) => b.id)).toEqual(["a"]);
    expect(out[0].children.map((b: any) => b.id)).toEqual(["b"]);
  });

  it("型の違う id・type・props・children を直す", () => {
    const out = repairBlockList([
      { id: 5, type: { toString: 1 }, props: "x", children: "y" },
      { id: "a", type: "paragraph", props: { ok: "s", n: 1, b: false, bad: { toString: 1 }, list: [1], nil: null }, children: [] },
    ]) as any[];
    expect(out[0]).toEqual({ id: "", type: "", props: {}, children: [] });
    expect(out[1].props).toEqual({ ok: "s", n: 1, b: false });
  });

  it("本文: 文字列 1 つは同じ文字の並びに、読めない形は消す", () => {
    const out = repairBlockList([paragraph("a", "plain"), paragraph("b", 5), paragraph("c", null)]) as any[];
    expect(out[0].content).toEqual([{ type: "text", text: "plain", styles: {} }]);
    expect("content" in out[1]).toBe(false);
    expect("content" in out[2]).toBe(false);
  });

  it("表: 読めない行を落とし、読めないセルは位置をずらさず空にする", () => {
    const out = repairBlockList([
      table([null, { cells: 5 }, { cells: [cell("s"), 7, { content: { toString: 1 }, props: [] }, "str", [text(1)]] }], {
        columnWidths: ["w", 80, null],
        headerRows: "1",
        headerCols: 1,
      }),
      table("rows"),
    ]) as any[];
    const content = out[0].content;
    expect(content.rows).toHaveLength(2);
    expect(content.rows[0].cells).toEqual([]);
    expect(content.rows[1].cells).toEqual([
      { type: "tableCell", content: [{ type: "text", text: "s", styles: {} }], props: { colspan: 1, rowspan: 1 } },
      [],
      { content: [], props: {} },
      [{ type: "text", text: "str", styles: {} }],
      [{ type: "text", text: "1", styles: {} }],
    ]);
    expect(content.columnWidths).toEqual([null, 80, null]);
    expect("headerRows" in content).toBe(false);
    expect(content.headerCols).toBe(1);
    expect(out[1].content.rows).toEqual([]);
  });

  it("2 回目は何も変えない。原型も書き換えない", () => {
    const weird = JSON.parse(
      '[{"id":"a","type":"paragraph","props":{"__proto__":{"x":1},"constructor":{"y":2}},"content":[{"__proto__":{"text":"p"},"type":"text","text":{"z":1},"styles":"s"}],"children":[{"__proto__":"s"}]}]',
    );
    const once = repairBlockList(weird);
    const frozen = JSON.stringify(once);
    expect(repairBlockList(once)).toBe(once);
    expect(JSON.stringify(once)).toBe(frozen);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(({} as Record<string, unknown>).text).toBeUndefined();
  });
});

describe("repairInlineList", () => {
  it("文字列だけの要素は同じ文字の要素に、種類の読めない要素は文字があれば残す", () => {
    const out = repairInlineList(["s", null, 5, { text: "t" }, { type: 1 }, { type: "text", text: 3, styles: { bold: true, color: "red", bad: 1 }, href: 5 }]) as any[];
    expect(out).toEqual([
      { type: "text", text: "s", styles: {} },
      { type: "text", text: "t" },
      { type: "text", text: "3", styles: { bold: true, color: "red" }, href: "" },
    ]);
  });

  it("リンクの中身も直す", () => {
    const out = repairInlineList([{ type: "link", href: "h", content: "label" }, { type: "link", href: "h", content: [null, text("ok")] }]) as any[];
    expect(out[0].content).toEqual([{ type: "text", text: "label", styles: {} }]);
    expect(out[1].content).toEqual([{ type: "text", text: "ok", styles: {} }]);
  });
});
