import { describe, expect, it, vi } from "vitest";
import { inkPreviewWidth, insertInkImage, isSlashOnlyBlock } from "./insert-ink-image";
import { inkSlashItem, setInkPadCallback } from "./slash-item";

function fakeEditor(blocks: any[]) {
  return {
    document: blocks,
    getBlock: (id: string) => blocks.find((b) => b.id === id),
    insertBlocks: vi.fn(),
    removeBlocks: vi.fn(),
  };
}

const image = { url: "local-media://abc", name: "手書き.png", cssWidth: 300 };

describe("画像ブロックの表示幅", () => {
  it("書いた幅をそのまま使い、上限と下限で切る", () => {
    expect(inkPreviewWidth(300)).toBe(300);
    expect(inkPreviewWidth(40)).toBe(160);
    expect(inkPreviewWidth(2000)).toBe(720);
    expect(inkPreviewWidth(Number.NaN)).toBe(720);
  });
});

describe("スラッシュだけの段落", () => {
  it("空・スラッシュだけは true、本文があれば false", () => {
    expect(isSlashOnlyBlock({ type: "paragraph", content: [] })).toBe(true);
    expect(isSlashOnlyBlock({ type: "paragraph", content: [{ type: "text", text: "/", styles: {} }] })).toBe(true);
    expect(isSlashOnlyBlock({ type: "paragraph", content: [{ type: "text", text: "メモ", styles: {} }] })).toBe(false);
  });
  it("段落でないブロックは消さない", () => {
    expect(isSlashOnlyBlock({ type: "image", content: undefined })).toBe(false);
    expect(isSlashOnlyBlock({ type: "heading", content: [] })).toBe(false);
  });
});

describe("手書きを画像ブロックとして入れる", () => {
  it("押したブロックのすぐ下に、標準の画像ブロックとして入れる", () => {
    const anchor = { id: "b1", type: "paragraph", content: [{ type: "text", text: "条件", styles: {} }] };
    const editor = fakeEditor([anchor]);
    expect(insertInkImage(editor, "b1", image)).toBe(true);
    expect(editor.insertBlocks).toHaveBeenCalledWith(
      [{ type: "image", props: { url: image.url, name: image.name, previewWidth: 300 } }],
      anchor,
      "after",
    );
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });

  it("スラッシュだけのブロックは置き換える", () => {
    const anchor = { id: "b1", type: "paragraph", content: [{ type: "text", text: "/", styles: {} }] };
    const editor = fakeEditor([anchor]);
    insertInkImage(editor, "b1", image);
    expect(editor.removeBlocks).toHaveBeenCalledWith([anchor]);
  });

  it("押したブロックが無くなっていたら末尾に入れ、何も消さない", () => {
    const last = { id: "b9", type: "paragraph", content: [] };
    const editor = fakeEditor([{ id: "b1", type: "paragraph", content: [] }, last]);
    expect(insertInkImage(editor, "gone", image)).toBe(true);
    expect(editor.insertBlocks.mock.calls[0][1]).toBe(last);
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });

  it("入れる先が無ければ false", () => {
    expect(insertInkImage(fakeEditor([]), null, image)).toBe(false);
    expect(insertInkImage(null, null, image)).toBe(false);
  });
});

describe("スラッシュメニューの「手書き」", () => {
  it("押されたエディタに登録した口だけを、カーソルのブロックを添えて呼ぶ", () => {
    const main = { getTextCursorPosition: () => ({ block: { id: "m1" } }) };
    const peek = { getTextCursorPosition: () => ({ block: { id: "p1" } }) };
    const openMain = vi.fn();
    const openPeek = vi.fn();
    setInkPadCallback(main, openMain);
    setInkPadCallback(peek, openPeek);
    inkSlashItem.onItemClick(peek);
    expect(openPeek).toHaveBeenCalledWith("p1");
    expect(openMain).not.toHaveBeenCalled();
  });

  it("登録を外したエディタでは何も起きない", () => {
    const editor = { getTextCursorPosition: () => ({ block: { id: "x" } }) };
    const open = vi.fn();
    setInkPadCallback(editor, open);
    setInkPadCallback(editor, null);
    inkSlashItem.onItemClick(editor);
    expect(open).not.toHaveBeenCalled();
  });
});
