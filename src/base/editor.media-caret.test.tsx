// @vitest-environment jsdom
// 写真などをドロップ・貼り付けで入れた直後は、下の段落にカーソルがある（続けて打てる）。
// ブロックが選ばれたままだと、打った文字はどこにも入らない。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { NodeSelection, TextSelection } from "prosemirror-state";
import { drop, mount, setupClipDom, text } from "../features/block-lifecycle/editor-clip.test-helpers";
import {
  forgetTypingBeforePick,
  insertInlineAtSlash,
  insertMediaBlock,
  rememberTypingBeforePick,
} from "./caret-after-media";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));

beforeAll(setupClipDom);
afterEach(cleanup);

const empty = (id: string) => ({ id, type: "paragraph", props: {}, children: [], content: [] });
const png = (name = "a.png") => new File(["x"], name, { type: "image/png" });
const uploadFile = async () => "local-media://F";
const shape = (editor: any) => editor.document.map((b: any) => b.type);
const selection = (editor: any) => editor.prosemirrorState.selection;
const cursor = (editor: any) => editor.getTextCursorPosition().block;

async function pasteFiles(editor: any, files: File[]) {
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        types: ["Files"],
        getData: () => "",
        items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })),
        files,
      },
    });
    editor.prosemirrorView.dom.dispatchEvent(event);
    await new Promise((r) => setTimeout(r, 20));
  });
}

function expectTypingBelow(editor: any, mediaIndex: number) {
  expect(selection(editor)).toBeInstanceOf(TextSelection);
  expect(cursor(editor).id).toBe(editor.document[mediaIndex + 1].id);
  expect(editor.document[mediaIndex + 1].type).toBe("paragraph");
}

describe.each([
  // 落とす位置はカーソルのある行の上（jsdom は座標から位置を測れない）
  ["ドロップ", (e: any, files: File[]) => drop(e, {}, { files, pos: selection(e).from })],
  ["貼り付け", pasteFiles],
] as const)("%sで入れた直後のカーソル", (_name, insert) => {
  it("末尾の空の行に入れると、写真の下に段落を 1 つ足して移る", async () => {
    const editor = await mount(true, [text("a", "本文"), empty("e")], true, { uploadFile });
    act(() => editor.setTextCursorPosition("e"));
    await insert(editor, [png()]);
    const at = shape(editor).indexOf("image");
    expectTypingBelow(editor, at);
    expect(shape(editor).slice(at)).toEqual(["image", "paragraph"]);
  });

  it("まとめて入れると最後の写真の下で、間に空の段落が残らない", async () => {
    const editor = await mount(true, [text("a", "本文"), empty("e")], true, { uploadFile });
    act(() => editor.setTextCursorPosition("e"));
    await insert(editor, [png("a.png"), png("b.png")]);
    const all = shape(editor);
    expectTypingBelow(editor, all.lastIndexOf("image"));
    expect(all.filter((t: string) => t === "paragraph").length).toBe(2);
    expect(selection(editor)).not.toBeInstanceOf(NodeSelection);
  });

  it.each([
    ["video/mp4", "a.mp4", "video"],
    ["audio/mpeg", "a.mp3", "audio"],
    ["application/pdf", "a.pdf", "file"],
  ])("%s の行も同じ", async (mime, name, type) => {
    const editor = await mount(true, [empty("e")], true, { uploadFile });
    act(() => editor.setTextCursorPosition("e"));
    await insert(editor, [new File(["x"], name, { type: mime })]);
    const at = shape(editor).indexOf(type);
    expect(at).toBeGreaterThanOrEqual(0);
    expectTypingBelow(editor, at);
  });

  it("ステップの中では、ステップの中の下の段落へ移る", async () => {
    const step = { id: "s", type: "step", props: {}, content: [], children: [empty("e")] };
    const editor = await mount(true, [step], true, { uploadFile });
    act(() => editor.setTextCursorPosition("e"));
    await insert(editor, [png()]);
    const children = editor.document[0].children;
    const at = children.findIndex((b: any) => b.type === "image");
    expect(children[at + 1].type).toBe("paragraph");
    expect(cursor(editor).id).toBe(children[at + 1].id);
  });
});

it("アップロードが遅れて終わっても、移した先のカーソルを奪わない", async () => {
  let finish: (url: string) => void = () => {};
  const slow = () => new Promise<string>((r) => (finish = r));
  const editor = await mount(true, [text("a", "本文"), empty("e")], true, { uploadFile: slow });
  act(() => editor.setTextCursorPosition("e"));
  await drop(editor, {}, { files: [png()] });
  expectTypingBelow(editor, shape(editor).indexOf("image"));
  act(() => editor.setTextCursorPosition("a", "end"));
  await act(async () => {
    finish("local-media://F");
    await new Promise((r) => setTimeout(r, 5));
  });
  expect(cursor(editor).id).toBe("a");
});

it("中身のあるファイルの置き換えでは、段落を足さない", async () => {
  const image = { id: "i", type: "image", props: { url: "local-media://OLD" }, children: [] };
  const editor = await mount(true, [image], true, { uploadFile });
  act(() => editor.setTextCursorPosition("i"));
  const before = shape(editor);
  await act(async () => {
    await editor.uploadFile(png(), "i");
  });
  expect(shape(editor)).toEqual(before);
});

describe("素材を選んで入れた直後のカーソル", () => {
  const image = { type: "image", props: { url: "local-media://F" } };

  it("「/」だけの行は消え、写真の下の段落へ移ってフォーカスが本文に戻る", async () => {
    const editor = await mount(true, [text("a", "本文"), text("s", "/")]);
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => insertMediaBlock(editor, { id: "s" }, image, { removeAnchor: true }));
    expect(shape(editor)).toEqual(["paragraph", "image", "paragraph"]);
    expectTypingBelow(editor, 1);
    expect(editor.isFocused()).toBe(true);
  });

  it("下に空の行があれば、それを使う", async () => {
    const editor = await mount(true, [text("a", "本文"), empty("e")]);
    act(() => insertMediaBlock(editor, { id: "a" }, image));
    expect(shape(editor)).toEqual(["paragraph", "image", "paragraph"]);
    expect(cursor(editor).id).toBe("e");
  });

  it("横並びの列の中では、同じ列の下の段落へ移る", async () => {
    const column = (id: string, child: any) => ({ id, type: "column", children: [child] });
    const editor = await mount(true, [
      { id: "cl", type: "columnList", children: [column("c1", text("x", "左")), column("c2", text("y", "右"))] },
    ]);
    act(() => insertMediaBlock(editor, { id: "x" }, image));
    const left = editor.document[0].children[0].children;
    expect(left.map((b: any) => b.type)).toEqual(["paragraph", "image", "paragraph"]);
    expect(cursor(editor).id).toBe(left[2].id);
  });
});

describe("複数枚の貼り付けの並び", () => {
  const item = (id: string, value: string) => ({ ...text(id, value), type: "bulletListItem" });
  const line = (b: any) =>
    b.type === "image"
      ? b.props.name
      : (b.content ?? []).map((c: any) => c.text).join("");

  it.each([
    ["文の途中（A／Z）", [text("a", "A"), text("z", "Z")], "a", ["A", "1", "2", "3", "", "Z"]],
    ["箇条書きの途中", [item("o", "one"), item("t", "three")], "o", ["one", "1", "2", "3", "", "three"]],
    ["空行の上", [text("a", "A"), empty("e"), text("z", "Z")], "e", ["A", "1", "2", "3", "", "Z"]],
    ["末尾", [text("a", "A")], "a", ["A", "1", "2", "3", ""]],
  ])("%s: 貼った順に連続し、空の段落は最後の 1 つだけ", async (_name, content, at, expected) => {
    const editor = await mount(true, content, true, { uploadFile });
    act(() => editor.setTextCursorPosition(at, "end"));
    await pasteFiles(editor, [png("1"), png("2"), png("3")]);
    expect(editor.document.map(line)).toEqual(expected);
    expect(cursor(editor).id).toBe(editor.document[expected.indexOf("3") + 1].id);
  });
});

describe("2 枚目が、足した空の段落に入るとき", () => {
  // 1 枚目の下に足した段落の上に、2 枚目が落ちる
  async function dropTwo(during: (editor: any) => void) {
    const finish: ((url: string) => void)[] = [];
    const editor = await mount(true, [text("a", "A"), empty("e")], true, {
      uploadFile: () => new Promise<string>((r) => finish.push(r)),
    });
    act(() => editor.setTextCursorPosition("e"));
    await drop(editor, {}, { files: [png("1"), png("2")], pos: selection(editor).from });
    const added = cursor(editor).id;
    let at = 0;
    editor.prosemirrorState.doc.descendants((n: any, pos: number) => {
      if (n.attrs?.id === added) at = pos + 2;
    });
    editor.prosemirrorView.posAtCoords = () => ({ pos: at, inside: -1 });
    act(() => during(editor));
    await act(async () => {
      finish[0]("local-media://1");
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(editor.getBlock(added).type).toBe("image");
    return editor;
  }

  it("利用者がよそへ移っていたら、カーソルを動かさない", async () => {
    const editor = await dropTwo((e) => e.setTextCursorPosition("a", "end"));
    expect(cursor(editor).id).toBe("a");
  });

  it("その段落にいたら、2 枚目の下へ移る", async () => {
    const editor = await dropTwo(() => {});
    const images = editor.document.map((b: any) => b.type).lastIndexOf("image");
    expectTypingBelow(editor, images);
  });
});

describe("ブロックの「ファイルを選ぶ」", () => {
  const blank = { id: "i", type: "image", props: {}, children: [] };
  const run = async (editor: any, during?: () => void) => {
    await act(async () => {
      const upload = editor.uploadFile(png("2"), "i");
      during?.();
      // 実物（UploadTab）と同じく、成功したら url を入れる
      await upload.then(
        (url: string) => editor.updateBlock("i", { props: { url } }),
        () => {},
      );
      await new Promise((r) => setTimeout(r, 5));
    });
  };

  it("成功してから、下の段落へ移る", async () => {
    let finish: (url: string) => void = () => {};
    const editor = await mount(true, [blank, text("a", "A")], true, {
      uploadFile: () => new Promise<string>((r) => (finish = r)),
    });
    act(() => editor.setTextCursorPosition("i"));
    await act(async () => {
      const upload = editor.uploadFile(png(), "i");
      // 待つ間は動かない（選ぶ窓は、選択が変わると閉じる）
      expect(cursor(editor).id).toBe("i");
      expect(shape(editor)).toEqual(["image", "paragraph"]);
      finish("local-media://F");
      editor.updateBlock("i", { props: { url: await upload } });
      await new Promise((r) => setTimeout(r, 5));
    });
    expectTypingBelow(editor, 0);
  });

  it("失敗したら、段落を足さず動かさない", async () => {
    const editor = await mount(true, [blank, text("a", "A")], true, {
      uploadFile: async () => {
        throw new Error("x");
      },
    });
    act(() => editor.setTextCursorPosition("i"));
    await run(editor);
    expect(shape(editor)).toEqual(["image", "paragraph"]);
    expect(cursor(editor).id).toBe("i");
  });

  it("待つ間によそへ移っていたら、動かさない", async () => {
    const editor = await mount(true, [blank, text("a", "A")], true, { uploadFile });
    act(() => editor.setTextCursorPosition("i"));
    await run(editor, () => editor.setTextCursorPosition("a", "end"));
    expect(cursor(editor).id).toBe("a");
    expect(shape(editor)).toEqual(["image", "paragraph"]);
  });

  it("前の貼り付けの控えは持ち越さない", async () => {
    const editor = await mount(true, [blank, text("a", "A"), empty("e")], true, { uploadFile });
    act(() => editor.setTextCursorPosition("e"));
    await pasteFiles(editor, [png("1")]);
    const before = cursor(editor).id;
    await run(editor);
    expect(cursor(editor).id).toBe(before);
  });
});

describe("素材のリンクを入れた直後", () => {
  const link = [
    { type: "text", text: "@doc", styles: {} },
    { type: "text", text: " ", styles: {} },
  ];
  const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));
  const textOf = (content: any[]) => content.map((c: any) => c.text).join("");

  it("本文にフォーカスが戻り、リンクのすぐ後ろから打てる", async () => {
    const editor = await mount(true, [text("s", "/"), text("z", "Z")]);
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => {
      editor.setTextCursorPosition("s", "end");
      insertInlineAtSlash(editor, editor.getBlock("s"), link, { clearBlock: true });
    });
    await tick();
    act(() => editor.insertInlineContent("X"));
    expect(textOf(editor.document[0].content)).toBe("@doc X");
    expect(editor.isFocused()).toBe(true);
  });

  it("表のセルでは、選んだセルに入る", async () => {
    const table = {
      id: "t",
      type: "table",
      content: { type: "tableContent", rows: [{ cells: ["a", "b"] }, { cells: ["c", "d"] }] },
    };
    const editor = await mount(true, [table]);
    // 1 行目の 1 つ目のセルの末尾
    let at = 0;
    editor.prosemirrorState.doc.descendants((n: any, pos: number) => {
      if (n.isText && n.text === "a") at = pos + 1;
    });
    act(() => editor.transact((tr: any) => tr.setSelection(TextSelection.create(tr.doc, at))));
    act(() => insertInlineAtSlash(editor, editor.getBlock("t"), link));
    await tick();
    const cells = editor.document[0].content.rows.flatMap((r: any) => r.cells.map((c: any) => textOf(c.content)));
    expect(cells).toEqual(["a@doc ", "b", "c", "d"]);
  });
});

describe("触る画面", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("素材を選んで入れても、フォーカスを持ってこない（画面のキーボードを出さない）", async () => {
    const editor = await mount(true, [text("a", "本文")]);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const focus = vi.spyOn(editor, "focus");
    act(() => insertMediaBlock(editor, { id: "a" }, { type: "image", props: { url: "local-media://F" } }));
    expect(focus).not.toHaveBeenCalled();
    expect(cursor(editor).id).toBe(editor.document[2].id);
  });

  it("開く前に本文で書いていたときは、選んだあと本文に戻す。窓を閉じたら持ち越さない", async () => {
    const editor = await mount(true, [text("a", "本文")]);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const focus = vi.spyOn(editor, "focus");
    const image = { type: "image", props: { url: "local-media://F" } };
    const openWhileTyping = () => {
      vi.spyOn(editor, "isFocused").mockReturnValueOnce(true);
      rememberTypingBeforePick(editor);
    };

    openWhileTyping();
    act(() => insertMediaBlock(editor, { id: "a" }, image));
    expect(focus).toHaveBeenCalledTimes(1);

    openWhileTyping();
    forgetTypingBeforePick(editor);
    act(() => insertMediaBlock(editor, { id: "a" }, image));
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
