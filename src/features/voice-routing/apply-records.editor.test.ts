// insertRecordsIntoSteps を実物の BlockNoteEditor（ヘッドレス）で確かめる。
// 偽エディタのテストでは、transact の中で直前に足したブロックの後ろへ続けて足せるか・
// 自分で振った id が通るかが分からないため（blocks/step/spike.test.ts と同じ作り方）。

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { StepBlock } from "../../blocks/step/view";
import { insertRecordsIntoSteps } from "./apply-records";

function makeEditor(initialContent: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: StepBlock() } as any,
  });
  return BlockNoteEditor.create({ schema, initialContent } as any);
}

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });
const step = (id: string, title: string, children: any[]) => ({
  id,
  type: "step",
  content: [{ type: "text", text: title, styles: {} }],
  children,
});
const texts = (block: any): string[] =>
  (block.children ?? []).map((c: any) => (c.content ?? []).map((x: any) => x.text ?? "").join(""));

describe("insertRecordsIntoSteps（実エディタ）", () => {
  it("ステップごとに、渡した順で本文の末尾へ足す", () => {
    const editor = makeEditor([
      step("s1", "計量", [para("強力粉 250 g")]),
      step("s2", "こねる", [para("")]),
      para("ステップの外の段落"),
    ]);
    const r = insertRecordsIntoSteps(editor, [
      { stepBlockId: "s1", text: "塩は 5 g", startMs: 60_000 },
      { stepBlockId: "s2", text: "打ち粉を少し足した", startMs: 300_000 },
      { stepBlockId: "s1", text: "イーストは 4 g 使った", startMs: 1_200_000 },
      { stepBlockId: "s2", text: "こね時間は 15 分", startMs: 1_260_000 },
      { stepBlockId: "none", text: "無いステップ" },
    ]);
    expect(r).toMatchObject({ inserted: 4, missing: 1 });
    // 入れた段落の id が入れた順で返る（編集履歴に残すため）。startMs は渡したものがそのまま付く
    expect(r.insertedBlocks).toHaveLength(4);
    expect(r.insertedBlocks.map((b) => b.startMs)).toEqual([60_000, 300_000, 1_200_000, 1_260_000]);
    const [s1, s2, outside] = editor.document as any[];
    expect(r.insertedBlocks[0].id).toBe(s1.children[1].id);
    expect(r.insertedBlocks[1].id).toBe(s2.children[0].id);
    expect(texts(s1)).toEqual(["強力粉 250 g", "塩は 5 g", "イーストは 4 g 使った"]);
    // 空の初期段落は置き換わり、空行を残さない
    expect(texts(s2)).toEqual(["打ち粉を少し足した", "こね時間は 15 分"]);
    expect(outside.type).toBe("paragraph");
    expect(editor.document).toHaveLength(3);
  });

  it("子の無いステップにも足せる", () => {
    const editor = makeEditor([step("s1", "冷却", [])]);
    const r = insertRecordsIntoSteps(editor, [
      { stepBlockId: "s1", text: "網の上で 30 分" },
      { stepBlockId: "s1", text: "粗熱が取れた" },
    ]);
    expect(r).toMatchObject({ inserted: 2, missing: 0 });
    expect(texts((editor.document as any[])[0])).toEqual(["網の上で 30 分", "粗熱が取れた"]);
  });

  it("ステップでないブロックには足さない", () => {
    const editor = makeEditor([{ id: "p1", ...para("ただの段落") }]);
    const r = insertRecordsIntoSteps(editor, [{ stepBlockId: "p1", text: "x" }]);
    expect(r).toEqual({ inserted: 0, missing: 1, insertedBlocks: [] });
    expect(editor.document).toHaveLength(1);
  });
});

describe("insertRecordsIntoSteps（本文の最後へ）", () => {
  it("stepBlockId が null なら、ステップの外・本文の最後へ渡した順に足す", () => {
    const editor = makeEditor([step("s1", "計量", [para("強力粉 250 g")]), para("まとめ")]);
    const r = insertRecordsIntoSteps(editor, [
      { stepBlockId: null, text: "外 1" },
      { stepBlockId: "s1", text: "内" },
      { stepBlockId: null, text: "外 2" },
    ]);
    expect(r).toMatchObject({ inserted: 3, missing: 0 });
    const top = editor.document.map((b: any) => (b.content ?? []).map((x: any) => x.text ?? "").join(""));
    // 末尾の空行は BlockNote が足すことがあるので、文字のある行だけを見る
    expect(top.filter((x: string) => x)).toEqual(["計量", "まとめ", "外 1", "外 2"]);
    expect(texts(editor.document[0])).toEqual(["強力粉 250 g", "内"]);
  });

  it("ステップの無いノート: 末尾の空の段落は置き換える", () => {
    const editor = makeEditor([para("メモ"), { type: "paragraph", content: [] }]);
    insertRecordsIntoSteps(editor, [{ stepBlockId: null, text: "声" }]);
    const top = editor.document.map((b: any) => (b.content ?? []).map((x: any) => x.text ?? "").join(""));
    expect(top).toEqual(["メモ", "声"]);
  });
});
