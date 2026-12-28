// @vitest-environment jsdom
// 写真などをドロップ・貼り付けで入れた直後は、下の段落にカーソルがある（続けて打てる）。
// ブロックが選ばれたままだと、打った文字はどこにも入らない。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { NodeSelection, TextSelection } from "prosemirror-state";
import { drop, mount, setupClipDom, text } from "../features/block-lifecycle/editor-clip.test-helpers";
import { insertMediaBlock } from "./caret-after-media";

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
