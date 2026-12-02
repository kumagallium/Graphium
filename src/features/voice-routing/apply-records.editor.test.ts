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
      { stepBlockId: "s1", text: "[10:01] 塩は 5 g" },
      { stepBlockId: "s2", text: "[10:05] 打ち粉を少し足した" },
      { stepBlockId: "s1", text: "[10:20] イーストは 4 g 使った" },
      { stepBlockId: "s2", text: "[10:21] こね時間は 15 分" },
      { stepBlockId: "none", text: "無いステップ" },
    ]);
    expect(r).toEqual({ inserted: 4, missing: 1 });
    const [s1, s2, outside] = editor.document as any[];
    expect(texts(s1)).toEqual(["強力粉 250 g", "[10:01] 塩は 5 g", "[10:20] イーストは 4 g 使った"]);
    // 空の初期段落は置き換わり、空行を残さない
    expect(texts(s2)).toEqual(["[10:05] 打ち粉を少し足した", "[10:21] こね時間は 15 分"]);
    expect(outside.type).toBe("paragraph");
    expect(editor.document).toHaveLength(3);
  });

  it("子の無いステップにも足せる", () => {
    const editor = makeEditor([step("s1", "冷却", [])]);
    const r = insertRecordsIntoSteps(editor, [
      { stepBlockId: "s1", text: "[11:00] 網の上で 30 分" },
      { stepBlockId: "s1", text: "[11:30] 粗熱が取れた" },
    ]);
    expect(r).toEqual({ inserted: 2, missing: 0 });
    expect(texts((editor.document as any[])[0])).toEqual(["[11:00] 網の上で 30 分", "[11:30] 粗熱が取れた"]);
  });

  it("ステップでないブロックには足さない", () => {
    const editor = makeEditor([{ id: "p1", ...para("ただの段落") }]);
    const r = insertRecordsIntoSteps(editor, [{ stepBlockId: "p1", text: "x" }]);
    expect(r).toEqual({ inserted: 0, missing: 1 });
    expect(editor.document).toHaveLength(1);
  });
});
