// @vitest-environment jsdom
// ノートの本文の [1] を番号として見せる装飾。一覧に「[1] 題」の行がある番号だけに付く
import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { buildReferenceMarkDecorations } from "./reference-marks-plugin";

const p = (content: any) => ({ type: "paragraph", content });
const h = (content: string, level = 2) => ({ type: "heading", props: { level }, content });
function marks(blocks: any[]) {
  const doc = BlockNoteEditor.create({ initialContent: blocks }).prosemirrorState.doc;
  return buildReferenceMarkDecorations(doc).find().map((d: any) => [doc.textBetween(d.from, d.to), d.type.attrs.title]);
}

describe("buildReferenceMarkDecorations", () => {
  it("一覧にある番号に、資料の題を添えて付ける", () => {
    expect(marks([
      p("温度[1]と時間[2][1]。無い番号[9]。"),
      h("References"),
      p([{ type: "text", text: "[1] ", styles: {} }, { type: "text", text: "@生地の記録", styles: { textColor: "blue" } }]),
      p("[2] 紙のメモ"),
    ])).toEqual([["[1]", "生地の記録"], ["[2]", "紙のメモ"], ["[1]", "生地の記録"]]);
  });

  it("日本語の見出しでも付き、節の後ろの本文にも付く", () => {
    expect(marks([h("参考文献"), p("[1] 資料"), h("付録"), p("補足[1]")])).toEqual([["[1]", "資料"]]);
  });

  it("番号の無い一覧・一覧の無いノート・コードには付けない", () => {
    expect(marks([p("配列[1]"), h("References"), { type: "bulletListItem", content: "資料" }])).toEqual([]);
    expect(marks([p("配列[1]")])).toEqual([]);
    expect(marks([p([{ type: "text", text: "a[1]", styles: { code: true } }]), h("References"), p("[1] 資料")])).toEqual([]);
  });
});
