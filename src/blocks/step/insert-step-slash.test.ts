import { describe, expect, it, vi } from "vitest";

vi.mock("./view", () => ({
  StepBlock: {},
  buildDefaultStepTitle: () => "ステップ 2",
  selectStepTitle: () => {},
}));

import { stepSlashItem } from "./index";
import { takePreviousStep } from "./insert-step";

describe("stepSlashItem", () => {
  // ブロックは差し込んだその場で描かれ、描画の中で相手を受け取る。後から預けると線がつながらない
  it("差し込まれた時点で、つなぐ相手を受け取れる", () => {
    const line = { id: "p1", type: "paragraph", content: [{ type: "text", text: "混ぜた" }], children: [] };
    const document = [{ id: "s1", type: "step", content: [], children: [line] }];
    let taken: string | null = null;
    const editor = {
      document,
      getTextCursorPosition: () => ({ block: line }),
      insertBlocks: vi.fn((blocks: any[], referenceId: string) => {
        expect(referenceId).toBe("s1");
        taken = takePreviousStep(blocks[0].id);
        return blocks;
      }),
      removeBlocks: vi.fn(),
    };
    stepSlashItem.onItemClick(editor);
    expect(editor.insertBlocks).toHaveBeenCalledOnce();
    expect(taken).toBe("s1");
  });
});
