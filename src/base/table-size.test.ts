// 大きな表・行の長さがそろわない表の変換（BlockNote のパッチ）
//
// パッチは占有格子を表につき 1 回だけ作り、行の長さがそろわず格子が中身よりずっと大きくなる表は断る。
// 断られた表は、修復（repair-initial-content.ts）が文字だけの段落にして開く。

import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema } from "@blocknote/core";
import { isInitialContentError, repairBlocksForSchema } from "./repair-initial-content";

const cell = (text: string, props: Record<string, unknown> = {}) => ({
  type: "tableCell",
  props,
  content: [{ type: "text", text, styles: {} }],
});
const table = (rows: any[][], extra: Record<string, unknown> = {}): any => ({
  id: "t",
  type: "table",
  content: { type: "tableContent", rows: rows.map((cells) => ({ cells })), ...extra },
});
/** 1 行目だけ n 列で、ほかの n 行は 1 セル */
const uneven = (n: number) => table([Array.from({ length: n }, (_, i) => cell(`h${i}`)), ...Array.from({ length: n }, () => [cell("a")])]);

describe("表の変換", () => {
  const open = (block: any) => (BlockNoteEditor.create({ initialContent: [block] } as any).document as any[])[0].content;

  it("4,000 行の表を、待たせずに開く", () => {
    const t = performance.now();
    const content = open(table(Array.from({ length: 4_000 }, (_, i) => [cell(`${i}`), cell("b"), cell("c")])));
    expect(performance.now() - t).toBeLessThan(5_000);
    expect(content.rows).toHaveLength(4_000);
    expect(content.rows[3_999].cells[0].content[0].text).toBe("3999");
  });

  it("結合したセルの列幅は、表の中の本当の位置の列から取る", () => {
    // 2 行目は、上から伸びる a に 1 列目を取られるので、c は 2・3 列目に入る
    const content = open(
      table([[cell("a", { rowspan: 2 }), cell("b", { colspan: 2 })], [cell("c", { colspan: 2 })]], { columnWidths: [10, 20, 30] }),
    );
    expect(content.columnWidths).toEqual([10, 20, 30]);
    expect(content.rows.map((r: any) => r.cells.map((c: any) => [c.content[0].text, c.props.colspan, c.props.rowspan]))).toEqual([
      [["a", 1, 2], ["b", 2, 1]],
      [["c", 2, 1]],
    ]);
  });

  it("行の長さがそろわない表は、少しなら今までどおり開き、膨大になるなら断る", () => {
    expect(open(uneven(50)).rows.map((r: any) => r.cells.length)).toEqual([50, ...Array(50).fill(1)]);
    const t = performance.now();
    expect(() => open(uneven(3_000))).toThrow("initialContent");
    // 結合の幅で横に広げた形も同じ
    const wide = table([Array.from({ length: 1_000 }, () => cell("a", { colspan: 1_000 })), ...Array.from({ length: 1_000 }, () => [cell("b")])]);
    expect(() => open(wide)).toThrow("initialContent");
    expect(performance.now() - t).toBeLessThan(5_000);
  });
});

describe("断られた表の修復", () => {
  it("文字だけの段落になり、ほかのブロックはそのまま", () => {
    const good = { id: "p", type: "paragraph", props: {}, children: [], content: [{ type: "text", text: "そのまま", styles: {} }] };
    let error: unknown;
    try {
      BlockNoteEditor.create({ initialContent: [good, uneven(500)] } as any);
    } catch (e) {
      error = e;
    }
    expect(isInitialContentError(error)).toBe(true);
    const { blocks, replaced } = repairBlocksForSchema(BlockNoteSchema.create(), [good, uneven(500)]);
    expect(replaced).toBe(1);
    expect(blocks[0]).toBe(good);
    expect(blocks[1]).toMatchObject({ id: "t", type: "paragraph" });
    expect(blocks[1].content[0].text.startsWith("h0 | h1 | h2")).toBe(true);
    expect(blocks[1].content[0].text.endsWith("\na\na")).toBe(true);
  });
});
