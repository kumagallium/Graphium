import { describe, expect, it, vi } from "vitest";
import {
  canInsertInk,
  floatingButtonPosition,
  isKeyboardUp,
  getInkUpload,
  inkPreviewWidth,
  insertInkBlock,
  isSlashOnlyBlock,
  markInkEditorFocused,
  replaceInkWithImage,
  setInkUpload,
} from "./insert-ink-image";
import { inkSlashItem } from "./slash-item";
import { INK_MIN_HEIGHT } from "./ink-model";

const para = (id: string, text = "") => ({
  id,
  type: "paragraph",
  content: text ? [{ type: "text", text, styles: {} }] : [],
});

function fakeEditor(doc: any[], cursorId?: string) {
  const editor = {
    document: doc,
    getTextCursorPosition: () => ({ block: doc.find((b) => b.id === cursorId) }),
    getBlock: (id: string) => doc.find((b) => b.id === id),
    insertBlocks: vi.fn((blocks: any[]) => blocks.map((b, i) => ({ ...b, id: `new${i}` }))),
    removeBlocks: vi.fn(),
    replaceBlocks: vi.fn(),
  };
  return editor;
}

describe("画像の表示幅", () => {
  it("書いた幅を使い、小さすぎ・大きすぎは丸める", () => {
    expect(inkPreviewWidth(475.4)).toBe(475);
    expect(inkPreviewWidth(40)).toBe(160);
    expect(inkPreviewWidth(2000)).toBe(720);
    expect(inkPreviewWidth(Number.NaN)).toBe(720);
  });
});

describe("スラッシュだけの段落", () => {
  it("空・スラッシュだけは true、文字があれば false、段落以外は false", () => {
    expect(isSlashOnlyBlock(para("a"))).toBe(true);
    expect(isSlashOnlyBlock(para("a", "/"))).toBe(true);
    expect(isSlashOnlyBlock(para("a", "メモ"))).toBe(false);
    expect(isSlashOnlyBlock({ id: "h", type: "heading", content: [] })).toBe(false);
    expect(isSlashOnlyBlock(null)).toBe(false);
  });
});

describe("保存の口（エディタごと）", () => {
  it("登録したエディタだけが入れられる。外すと入れられない", () => {
    const main = {};
    const peek = {};
    const upload = vi.fn(async () => "local-media://f1");
    setInkUpload(main, upload);
    expect(canInsertInk(main)).toBe(true);
    expect(canInsertInk(peek)).toBe(false);
    expect(getInkUpload(main)).toBe(upload);
    setInkUpload(main, null);
    expect(canInsertInk(main)).toBe(false);
    expect(getInkUpload(main)).toBeNull();
  });
});

describe("手書きの欄を入れる", () => {
  const inkBlock = [{ type: "ink", props: { strokes: "", height: INK_MIN_HEIGHT } }];

  it("スラッシュ: カーソルの行の下に入れる。文字のある行は消さない", () => {
    const doc = [para("a", "手順 1"), para("b", "手順 2")];
    const editor = fakeEditor(doc, "a");
    expect(insertInkBlock(editor, "cursor")).toBe("new0");
    expect(editor.insertBlocks).toHaveBeenCalledWith(inkBlock, doc[0], "after");
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });

  it("スラッシュ: カーソルの行がスラッシュだけなら、置き換える", () => {
    const doc = [para("a", "手順 1"), para("b", "/")];
    const editor = fakeEditor(doc, "b");
    insertInkBlock(editor, "cursor");
    expect(editor.insertBlocks).toHaveBeenCalledWith(inkBlock, doc[1], "after");
    expect(editor.removeBlocks).toHaveBeenCalledWith([doc[1]]);
  });

  it("ボタン: カーソルを置いたことが無ければ末尾に入れ、末尾の空行は消さない", () => {
    const doc = [para("a", "手順 1"), para("b")];
    const editor = fakeEditor(doc, "a");
    insertInkBlock(editor, "auto");
    expect(editor.insertBlocks).toHaveBeenCalledWith(inkBlock, doc[1], "after");
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });

  it("ボタン: カーソルを置いたことがあれば、その行の下に入れる", () => {
    const doc = [para("a", "手順 1"), para("b", "手順 2")];
    const editor = fakeEditor(doc, "a");
    markInkEditorFocused(editor);
    insertInkBlock(editor, "auto");
    expect(editor.insertBlocks).toHaveBeenCalledWith(inkBlock, doc[0], "after");
  });

  it("ノートに空行 1 つだけのときは、その行を消さない（文書を空にしない）", () => {
    const doc = [para("a")];
    const editor = fakeEditor(doc, "a");
    insertInkBlock(editor, "cursor");
    expect(editor.removeBlocks).not.toHaveBeenCalled();
  });

  it("スラッシュ項目は、押したエディタに欄を入れる", () => {
    const doc = [para("a", "/")];
    const editor = fakeEditor([...doc, para("b", "x")], "a");
    inkSlashItem.onItemClick(editor as any);
    expect(editor.insertBlocks).toHaveBeenCalledTimes(1);
  });
});

describe("書き終えた欄を画像に替える", () => {
  it("欄を画像ブロックに置き換える", () => {
    const ink = { id: "ink1", type: "ink", props: {} };
    const editor = fakeEditor([para("a", "x"), ink]);
    expect(replaceInkWithImage(editor, "ink1", { url: "local-media://f1", name: "手書き.png", cssWidth: 400 })).toBe(true);
    expect(editor.replaceBlocks).toHaveBeenCalledWith(
      [ink],
      [{ type: "image", props: { url: "local-media://f1", name: "手書き.png", previewWidth: 400 } }],
    );
  });

  it("欄がもう無ければ何もしない", () => {
    const editor = fakeEditor([para("a", "x")]);
    expect(replaceInkWithImage(editor, "ink1", { url: "u", name: "n", cssWidth: 400 })).toBe(false);
    expect(editor.replaceBlocks).not.toHaveBeenCalled();
  });
});

describe("キーボードの上のペンのボタン", () => {
  it("見える高さが 150px より大きく縮んだら、キーボードが出たとみなす", () => {
    expect(isKeyboardUp(1024, 1024)).toBe(false);
    expect(isKeyboardUp(1024, 900)).toBe(false);
    expect(isKeyboardUp(1024, 600)).toBe(true);
  });

  it("見えている範囲の右下に置く。画面ごと上へずれたぶん（offsetTop）を足す", () => {
    // iPad のアプリ: キーボードで画面が 498px 上へずれ、見える高さが 526px になった
    expect(floatingButtonPosition({ offsetLeft: 0, offsetTop: 498, width: 1024, height: 526 }, 44)).toMatchObject({
      left: 968,
      top: 968,
    });
    // ずれが無いとき（キーボードが下から重なるだけの環境）
    expect(floatingButtonPosition({ offsetLeft: 0, offsetTop: 0, width: 800, height: 400 }, 44, 12)).toMatchObject({
      left: 744,
      top: 344,
    });
  });
});
