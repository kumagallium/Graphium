// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { buildMentionKindDecorations } from "./mention-kind-plugin";

const blue = (text: string, styles = {}) => ({ type: "text", text, styles: { textColor: "blue", ...styles } });
const plain = (text: string) => ({ type: "text", text, styles: {} });

/** 装飾の付いた文字を、クラスごとに読み出す */
function decorated(blocks: any[], className: string): string[] {
  const doc = BlockNoteEditor.create({ initialContent: blocks }).prosemirrorState.doc;
  return buildMentionKindDecorations(doc)
    .find()
    .filter((d) => (d as any).type.attrs.class === className)
    .map((d) => doc.textBetween(d.from, d.to));
}
/** 隠す文字 */
const hidden = (blocks: any[]) => decorated(blocks, "gm-mention-kind");
/** 線の印を重ねる文字 */
const marked = (blocks: any[]) => decorated(blocks, "gm-mention-ai");
const paragraph = (...content: any[]) => [{ type: "paragraph", content }];

describe("buildMentionKindDecorations", () => {
  it("以前の形の、種類の英語だけを隠す", () => {
    expect(hidden(paragraph(plain("前回は"), blue("@🤖 Topic: 発酵"), plain(" と "), blue("@🤖 Concept: 塩")))).toEqual(["Topic: ", "Concept: "]);
  });

  it("途中でスタイルが分かれていても隠す", () => {
    expect(hidden(paragraph(blue("@🤖 To"), blue("pic: 発酵", { bold: true })))).toEqual(["Topic: "]);
  });

  it("表のセルの中でも隠す", () => {
    const table = { type: "table", content: { type: "tableContent", rows: [{ cells: [[blue("@🤖 Summary: 発酵")], [plain("x")]] }] } };
    expect(hidden([table])).toEqual(["Summary: "]);
  });

  it("今の形・人のノート・色の無い文字・題の無いものは隠さない", () => {
    expect(hidden(paragraph(blue("@🤖 発酵"), plain("@🤖 Topic: 発酵"), blue("@Topic: 発酵"), plain("。"), blue("@🤖 Topic: ")))).toEqual([]);
  });

  it("ナレッジへのリンクの 🤖 だけに印を重ねる（本人が書いた 🤖 はそのまま）", () => {
    expect(marked(paragraph(blue("@🤖 発酵"), plain(" と "), blue("@🤖 Topic: 塩"), plain("🤖 と書いた"), blue("@人のノート 🤖 の話")))).toEqual(["🤖", "🤖"]);
  });
});
