import { describe, expect, it, vi } from "vitest";
import { insertPhotoBlock } from "./insert-photo";

describe("右下の道具の写真", () => {
  it("カーソルを置いたことが無いエディタでは、末尾に画像ブロックを入れる", () => {
    const doc = [{ id: "a", type: "paragraph", content: [{ type: "text", text: "x" }] }, { id: "b", type: "paragraph", content: [] }];
    const insertBlocks = vi.fn(() => [{ id: "new" }]);
    const editor = { document: doc, insertBlocks, removeBlocks: vi.fn(), getTextCursorPosition: () => ({ block: doc[0] }) };
    expect(insertPhotoBlock(editor, { url: "asset://1", name: "photo.jpg" })).toBe("new");
    expect(insertBlocks).toHaveBeenCalledWith([{ type: "image", props: { url: "asset://1", name: "photo.jpg" } }], doc[1], "after");
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });
});
