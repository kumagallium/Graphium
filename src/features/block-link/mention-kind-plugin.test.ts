// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { buildMentionKindDecorations } from "./mention-kind-plugin";

const blue = (text: string, styles = {}) => ({ type: "text", text, styles: { textColor: "blue", ...styles } });
const plain = (text: string) => ({ type: "text", text, styles: {} });

/** 隠す文字を読み出す */
function hidden(blocks: any[]): string[] {
  const doc = BlockNoteEditor.create({ initialContent: blocks }).prosemirrorState.doc;
  return buildMentionKindDecorations(doc)
    .find()
    .map((d) => doc.textBetween(d.from, d.to));
}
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

  it("今の形・人のノート・色の無い文字・題の無いものには何もしない", () => {
    expect(hidden(paragraph(blue("@🤖 発酵"), plain("@🤖 Topic: 発酵"), blue("@Topic: 発酵"), plain("。"), blue("@🤖 Topic: ")))).toEqual([]);
  });
});
