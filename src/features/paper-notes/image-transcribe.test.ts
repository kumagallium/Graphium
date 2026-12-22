import { describe, expect, it, vi } from "vitest";
import {
  canTranscribeImage,
  imageMimeFromName,
  insertBelowImageAndCollapse,
  openImageTranscribe,
  setImageTranscribeOpener,
} from "./image-transcribe";

const source = { blockId: "img1", fileId: "f1", name: "手書き 2026-12-21 14.05.png" };

describe("画像をテキストにする開き手", () => {
  it("登録したエディタだけで開ける", () => {
    const main = {};
    const peek = {};
    const open = vi.fn();
    setImageTranscribeOpener(main, open);
    expect(canTranscribeImage(main)).toBe(true);
    expect(canTranscribeImage(peek)).toBe(false);
    expect(openImageTranscribe(peek, source)).toBe(false);
    expect(openImageTranscribe(main, source)).toBe(true);
    expect(open).toHaveBeenCalledWith(source);
  });

  it("登録を外すと開けない", () => {
    const editor = {};
    const open = vi.fn();
    setImageTranscribeOpener(editor, open);
    setImageTranscribeOpener(editor, null);
    expect(canTranscribeImage(editor)).toBe(false);
    expect(openImageTranscribe(editor, source)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("エディタが無ければ何もしない", () => {
    expect(canTranscribeImage(null)).toBe(false);
    expect(openImageTranscribe(undefined, source)).toBe(false);
  });
});

describe("ファイル名から画像の MIME", () => {
  it("よくある拡張子を引き、分からなければ undefined", () => {
    expect(imageMimeFromName("手書き 2026-12-21 14.05.png")).toBe("image/png");
    expect(imageMimeFromName("IMG_0001.JPG")).toBe("image/jpeg");
    expect(imageMimeFromName("a.jpeg")).toBe("image/jpeg");
    expect(imageMimeFromName("a.heic")).toBe("image/heic");
    expect(imageMimeFromName("noext")).toBeUndefined();
    expect(imageMimeFromName("")).toBeUndefined();
  });
});

describe("画像のすぐ下に入れて畳む", () => {
  function fakeEditor(blocks: any[]) {
    const calls: string[] = [];
    return {
      calls,
      getBlock: (id: string) => blocks.find((b) => b.id === id),
      insertBlocks: vi.fn(() => calls.push("insert")),
      updateBlock: vi.fn(() => calls.push("update")),
      transact: vi.fn((fn: () => void) => {
        calls.push("begin");
        fn();
        calls.push("end");
      }),
    };
  }
  const text = [{ id: "t1", type: "paragraph", content: [{ type: "text", text: "180 ℃ 20 分", styles: {} }] }];

  it("画像の下に入れ、画像は消さずにプレビューだけ畳む。1 回の変更にまとめる", () => {
    const image = { id: "img1", type: "image", props: { url: "local-media://f1", showPreview: true } };
    const editor = fakeEditor([image]);
    expect(insertBelowImageAndCollapse(editor, "img1", text)).toBe(true);
    expect(editor.insertBlocks).toHaveBeenCalledWith(text, image, "after");
    expect(editor.updateBlock).toHaveBeenCalledWith(image, { props: { showPreview: false } });
    expect(editor.calls).toEqual(["begin", "insert", "update", "end"]);
  });

  it("画像ブロックがもう無ければ何もしない（呼び出し側が末尾へ入れる）", () => {
    const editor = fakeEditor([]);
    expect(insertBelowImageAndCollapse(editor, "img1", text)).toBe(false);
    expect(editor.insertBlocks).not.toHaveBeenCalled();
  });

  it("入れるものが無ければ畳まない", () => {
    const image = { id: "img1", type: "image", props: {} };
    const editor = fakeEditor([image]);
    expect(insertBelowImageAndCollapse(editor, "img1", [])).toBe(false);
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("同じ id が画像でないブロックに替わっていたら、入れるだけで畳まない", () => {
    const para = { id: "img1", type: "paragraph", content: [] };
    const editor = fakeEditor([para]);
    expect(insertBelowImageAndCollapse(editor, "img1", text)).toBe(true);
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });
});
