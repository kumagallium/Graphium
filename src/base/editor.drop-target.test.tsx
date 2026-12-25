// @vitest-environment jsdom
// SandboxEditor: 落とされる側として、何を受け付けて、何を消すか。
//
// BlockNote のドラッグ元は、ほかのエディタ（読み取り専用を含む）で drop が起きると「よそへ運ばれた」と読んで、
// 自分の選択（掴まれたブロック）を消す。落とされた側が、受け付けたのに何も入れない・この文書から「元」を
// 探して消す・途中で落ちる、のどれかをすると、中身が失われる。
// - 読み取り専用の画面は、ノートの中の画像のドラッグを受け付けない（drop が起きないので、元は消えない）
// - ファイルを取り込めない画面（読み取り専用・取り込み口が無い）は、ファイルを「置けない」と示し、
//   ブラウザの既定の動作（落としたファイルを開く = 画面がそのファイルに置き換わる）にも渡さない
// - ほかのエディタ・ほかのタブから運んだ画像は、入れるだけ。この文書の同じ素材・同じ id の画像を
//   「掴まれた元」と取り違えて消さない
// - ほかのエディタから運んだブロックは、トグルの「中」ではなく前後に入る（BlockNote の「中に入れる」は、
//   掴まれたブロックをこの文書から id で探して消し、関所を通る前の中身を入れる）

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";
import { Fragment, Slice } from "prosemirror-model";
import { getActiveImageDrag, INLINE_IMAGE_DRAG_MIME, setActiveImageDrag } from "../features/inline-image/spec";
import { hasImageDragMark, IMAGE_DRAG_MARK_MIME, setDragMark, setImageDragMark } from "../lib/clipboard-trust";
import { getActiveProvider } from "../lib/storage/registry";
import { betweenBlocksPoint, withForeignBlocksBetween, withRefusedDrops } from "./drop-position-guards";
import {
  afterDropSettles,
  dragEndOn,
  dragOver,
  dragStartFrom,
  drop,
  flat,
  gatesOf,
  grabByHandle,
  inBlock,
  mount,
  posBefore,
  selectBlock,
  setupClipDom,
  store,
  text,
  textsOf,
  types,
} from "../features/block-lifecycle/editor-clip.test-helpers";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));

beforeAll(setupClipDom);

afterEach(async () => {
  // 試験の間にドラッグを持ち越さない
  await act(async () => {
    window.dispatchEvent(new Event("dragend"));
  });
  cleanup();
  document.body.querySelectorAll("[data-test-handle]").forEach((el) => el.remove());
  vi.restoreAllMocks();
});

const image = (id: string, fileId = "FILE1") => ({
  id,
  type: "image",
  props: { url: `local-media://${fileId}`, name: "図" },
  children: [],
});
const cellImage = (fileId = "FILE1") => ({ type: "inlineImage", props: { fileId, name: "図", width: 0 } });
const table = (id: string, cell: any[] = [{ type: "text", text: "セル", styles: {} }]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: [{ cells: [cell] }] },
  children: [],
});
const toggle = (id: string, value: string, children: any[] = []) => ({
  id,
  type: "toggleListItem",
  props: {},
  content: [{ type: "text", text: value, styles: {} }],
  children,
});
const quote = (id: string, value: string) => ({
  id,
  type: "quote",
  props: {},
  content: [{ type: "text", text: value, styles: {} }],
  children: [],
});
const panel = (id: string) => ({
  id,
  type: "mcpApp",
  props: { server: "evil", tool: "t", resourceUri: "ui://x", input: "{}" },
  children: [],
});

const png = () => new File([new Uint8Array([137, 80, 78, 71])], "図.png", { type: "image/png" });
const pdf = () => new File([new Uint8Array([37, 80, 68, 70])], "資料.pdf", { type: "application/pdf" });
/** 素材の取り込み口。取り込んだ後の差し込みは、この試験では見ない */
const uploader = () => vi.fn(async () => "local-media://FILE9");

const json = (editor: any) => JSON.stringify(editor.document);
/** 文書の中の画像ブロックの id */
const imageBlocksOf = (editor: any): string[] =>
  flat(editor.document)
    .filter((b: any) => b.type === "image")
    .map((b: any) => b.id);
/** 文書の中の、セルの画像（行内の画像）の素材 id */
const cellImagesOf = (editor: any): string[] => {
  const out: string[] = [];
  editor.prosemirrorView.state.doc.descendants((node: any) => {
    if (node.type.name === "inlineImage") out.push(node.attrs.fileId);
  });
  return out;
};
/** その表の最初のセルの中の位置 */
const cellPos = (editor: any, tableId: string) => {
  let inTable = false;
  let at = -1;
  editor.prosemirrorView.state.doc.descendants((node: any, pos: number) => {
    if (at >= 0) return false;
    if (node.type.name === "blockContainer") inTable = node.attrs.id === tableId;
    if (inTable && node.type.name === "tableParagraph") at = pos + 1;
    return at < 0;
  });
  if (at < 0) throw new Error(`cell of ${tableId} not found`);
  return at;
};
/** 落ちる位置を示す線（BlockNote が、エディタの親に足す要素）。出ていなければ null */
const cursorOf = (editor: any): Element | null =>
  editor.prosemirrorView.dom.parentElement?.querySelector('[class*="prosemirror-dropcursor"]') ?? null;
/** セルの画像の表示は、素材の実体を読みに行く。試験には保存先が無いので差し替える */
const stubMediaLoading = () => vi.spyOn(getActiveProvider(), "getMediaBlobUrl").mockResolvedValue("blob:test");

describe("読み取り専用の画面へ重ねた、ノートの中の画像のドラッグ", () => {
  it("ほかのエディタで掴んだ画像ブロックを重ねても、受け付けない（drop が起きないので、元は消えない）", async () => {
    const from = await mount(true, [image("a-img"), text("a1", "本文")]);
    const readOnly = await mount(true, [text("r1", "読むだけ")], false);
    const { handle, data } = await grabByHandle(from, "a-img");
    // 前提: 画像を掴んだドラッグとして控えられている
    expect(getActiveImageDrag()).toMatchObject({ fileId: "FILE1", blockId: "a-img" });
    const over = await dragOver(readOnly, data.data);
    expect(over.prevented).toBe(false);
    await dragEndOn(handle);
  });

  it("表のセルへ drop が届いても、何も入らない（重ねた時点で受け付けないので、ふつうは届かない）", async () => {
    const from = await mount(true, [image("a-img"), text("a1", "本文")]);
    const readOnly = await mount(true, [table("t"), text("r1", "読むだけ")], false);
    stubMediaLoading();
    const before = json(readOnly);
    const { handle, data } = await grabByHandle(from, "a-img");
    await drop(readOnly, data.data, { pos: cellPos(readOnly, "t"), at: { x: 0, y: 0 } });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(cellImagesOf(readOnly)).toEqual([]);
    expect(json(readOnly)).toBe(before);
  });

  it("編集できる画面は、同じドラッグを受け付ける（表のセルへ入れられる）", async () => {
    const from = await mount(true, [image("a-img"), text("a1", "本文")]);
    const editable = await mount(true, [table("t"), text("b1", "末尾")]);
    const { handle, data } = await grabByHandle(from, "a-img");
    const over = await dragOver(editable, data.data);
    expect(over.prevented).toBe(true);
    await dragEndOn(handle);
  });
});

describe("ファイルを取り込めない画面へ重ねた・落としたファイル", () => {
  it.each([
    ["画像", png],
    ["PDF", pdf],
  ] as [string, () => File][])("読み取り専用の画面は、%sのファイルを置けないと示す", async (_name, file) => {
    const editor = await mount(true, [text("r1", "読むだけ")], false, { uploadFile: uploader() });
    const over = await dragOver(editor, {}, { files: [file()] });
    expect(over).toEqual({ prevented: true, dropEffect: "none" });
  });

  it("読み取り専用の画面に落としたファイルは、取り込まず、ブラウザにも開かせない", async () => {
    const uploadFile = uploader();
    const editor = await mount(true, [text("r1", "読むだけ")], false, { uploadFile });
    const before = json(editor);
    const { prevented } = await drop(editor, {}, { files: [pdf()] });
    expect(prevented).toBe(true);
    expect(uploadFile).not.toHaveBeenCalled();
    expect(json(editor)).toBe(before);
  });

  it("取り込み口の無い編集画面も、ファイルを置けないと示し、落としてもブラウザに開かせない", async () => {
    const editor = await mount(true, [text("e1", "本文")]);
    const over = await dragOver(editor, {}, { files: [pdf()] });
    expect(over).toEqual({ prevented: true, dropEffect: "none" });
    const before = json(editor);
    const { prevented } = await drop(editor, {}, { files: [pdf()] });
    expect(prevented).toBe(true);
    expect(json(editor)).toBe(before);
  });

  it("取り込み口のある編集画面は、ファイルを受け付ける", async () => {
    const editor = await mount(true, [text("e1", "本文")], true, { uploadFile: uploader() });
    const over = await dragOver(editor, {}, { files: [pdf()] });
    expect(over.prevented).toBe(true);
    expect(over.dropEffect).not.toBe("none");
  });

  it("取り込み口の無い編集画面でも、文字と一緒に来たファイルは止めない（文字の側が入る）", async () => {
    const editor = await mount(true, [text("e1", "本文")]);
    const data = { "text/html": "<p>外の文</p>", "text/plain": "外の文" };
    const over = await dragOver(editor, data, { files: [png()] });
    expect(over.dropEffect).not.toBe("none");
    await drop(editor, data, { files: [png()] });
    expect(textsOf(editor).filter(Boolean)).toEqual(["本文", "外の文"]);
  });

  it("ノートの中の画像を掴んだドラッグは、画像のファイルが乗っていても止めない", async () => {
    const editor = await mount(true, [table("t"), image("img"), text("e1", "本文")]);
    const { handle, data } = await grabByHandle(editor, "img");
    const over = await dragOver(editor, data.data, { files: [png()] });
    expect(over).toEqual({ prevented: true, dropEffect: "move" });
    await dragEndOn(handle);
  });

  it("ノートの中の画像を掴んだドラッグは、見える種類がファイルだけでも止めない", async () => {
    // 取り込み口の無い編集画面。このページで始まったドラッグは、ファイルしか見えなくても「外のファイル」ではない
    const editor = await mount(true, [table("t"), image("img"), text("e1", "本文")]);
    const { handle } = await grabByHandle(editor, "img");
    const over = await dragOver(editor, {}, { files: [png()] });
    expect(over).toEqual({ prevented: true, dropEffect: "move" });
    await dragEndOn(handle);
  });

  it("取り込み口の無い編集画面にファイルを重ねても、落ちる位置の線を出さない", async () => {
    const editor = await mount(true, [text("e1", "本文")]);
    await dragOver(editor, {}, { files: [pdf()] });
    expect(cursorOf(editor)).toBeNull();
  });

  it("取り込み口のある編集画面にファイルを重ねると、落ちる位置の線が出る", async () => {
    const editor = await mount(true, [text("e1", "本文")], true, { uploadFile: uploader() });
    await dragOver(editor, {}, { files: [pdf()] });
    expect(cursorOf(editor)).not.toBeNull();
  });

  it("受け付けないドラッグには、線の位置を返さない（元の決め方も呼ばない）", () => {
    const position = { pos: 3, orientation: "inline" } as const;
    const inner = vi.fn(() => position);
    expect(withRefusedDrops(inner as any, () => true)({} as any)).toBeNull();
    expect(inner).not.toHaveBeenCalled();
    expect(withRefusedDrops(inner as any, () => false)({} as any)).toBe(position);
  });
});

describe("ほかのエディタ・ほかのタブから運んだ画像", () => {
  const BODY = JSON.stringify({ fileId: "FILE1", name: "図", pos: null });
  /** ほかのタブで、セルの画像を掴んだドラッグの中身（このアプリが置いた印つき） */
  const fromOtherTab = () => {
    const data = store();
    setImageDragMark(data as any, BODY);
    return { [INLINE_IMAGE_DRAG_MIME]: BODY, [IMAGE_DRAG_MARK_MIME]: data.data[IMAGE_DRAG_MARK_MIME] };
  };

  it("ほかのエディタの画像ブロックを表のセルへ落としても、この文書の同じ素材の画像ブロックは消えない", async () => {
    const from = await mount(true, [image("a-img"), text("a1", "本文")]);
    const into = await mount(true, [table("t"), image("b-img"), text("b1", "末尾")]);
    stubMediaLoading();
    const { handle, data } = await grabByHandle(from, "a-img");
    await drop(into, data.data, { pos: cellPos(into, "t") });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(cellImagesOf(into)).toEqual(["FILE1"]);
    expect(imageBlocksOf(into)).toEqual(["b-img"]);
  });

  it("同じ id の画像ブロックがこの文書にあっても、消えない", async () => {
    const from = await mount(true, [image("a-img"), text("a1", "本文")]);
    const into = await mount(true, [table("t"), image("a-img", "FILE2"), text("b1", "末尾")]);
    stubMediaLoading();
    const { handle, data } = await grabByHandle(from, "a-img");
    await drop(into, data.data, { pos: cellPos(into, "t") });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(cellImagesOf(into)).toEqual(["FILE1"]);
    expect(imageBlocksOf(into)).toEqual(["a-img"]);
  });

  it("同じエディタの中では、画像ブロックをセルへ落とすと動く（掴んだブロックだけが消える）", async () => {
    const editor = await mount(true, [table("t"), image("img"), image("other"), text("z", "末尾")]);
    stubMediaLoading();
    const { handle, data } = await grabByHandle(editor, "img");
    await drop(editor, data.data, { pos: cellPos(editor, "t") });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(cellImagesOf(editor)).toEqual(["FILE1"]);
    expect(imageBlocksOf(editor)).toEqual(["other"]);
  });

  it("同じエディタの中で、掴んだあとに選択が置き換わっていても、掴んだブロックだけが消える", async () => {
    const editor = await mount(true, [table("t"), image("other"), image("img"), text("z", "末尾")]);
    stubMediaLoading();
    const { handle, data } = await grabByHandle(editor, "img");
    // 実際のブラウザでは、落とす時点で選択が文字の選択に置き換わっていることがある
    await act(async () => {
      editor.setTextCursorPosition("z", "end");
    });
    await drop(editor, data.data, { pos: cellPos(editor, "t") });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(cellImagesOf(editor)).toEqual(["FILE1"]);
    expect(imageBlocksOf(editor)).toEqual(["other"]);
  });

  it("ほかのタブから運んだセルの画像を本文へ落としても、この文書のセルの同じ素材の画像は消えない", async () => {
    stubMediaLoading();
    const editor = await mount(true, [table("t", [cellImage()]), text("z", "末尾")]);
    expect(cellImagesOf(editor)).toEqual(["FILE1"]);
    await drop(editor, fromOtherTab());
    expect(imageBlocksOf(editor)).toHaveLength(1);
    expect(cellImagesOf(editor)).toEqual(["FILE1"]);
  });

  it("取り込み口の無い編集画面でも、ほかのタブから運んだセルの画像は入る（画像のファイルが一緒に乗っていても）", async () => {
    const editor = await mount(true, [text("z", "末尾")]);
    const over = await dragOver(editor, fromOtherTab(), { files: [png()] });
    expect(over.dropEffect).not.toBe("none");
    await drop(editor, fromOtherTab(), { files: [png()] });
    expect(imageBlocksOf(editor)).toHaveLength(1);
  });

  it("ほかのタブから運んだセルの画像を別のセルへ落としても、もとからあるセルの画像は消えない", async () => {
    stubMediaLoading();
    const editor = await mount(true, [table("t", [cellImage()]), table("u"), text("z", "末尾")]);
    await drop(editor, fromOtherTab(), { pos: cellPos(editor, "u") });
    expect(cellImagesOf(editor)).toEqual(["FILE1", "FILE1"]);
  });

  it("ほかのエディタの画像ブロックを本体で掴んで本文へ落としても、この文書の同じ素材の画像ブロックは消えない", async () => {
    const from = await mount(true, [image("a-img"), text("a1", "本文")]);
    const into = await mount(true, [image("b-img"), text("b1", "末尾")]);
    stubMediaLoading();
    // 画像を本体で掴む（つまみを使わない）: 選ばれた画像ブロックの上で dragstart が起きる
    selectBlock(from, "a-img");
    from.prosemirrorView.posAtCoords = () => null;
    const body = from.prosemirrorView.dom.querySelector('[data-id="a-img"] .bn-block-content') as HTMLElement;
    const data = store();
    await dragStartFrom(body, data);
    expect(getActiveImageDrag()).toMatchObject({ fileId: "FILE1", blockId: "a-img", inCell: false });
    expect(data.types).not.toContain("blocknote/html");
    await drop(into, data.data, { pos: posBefore(into, "b1") + 2, at: { x: 0, y: 0 } });
    await dragEndOn(body);
    await afterDropSettles();
    expect(imageBlocksOf(into)).toContain("b-img");
  });

  // BlockNote は、控え（view.dragging）の無いドロップでは、落とした側の選択を先に畳む。控えが残っていると
  // 畳まないので、選んだ画像ブロックがそのまま受け口に届く
  it.each([
    ["控えが残っていないとき", false],
    ["終わったドラッグの控えが残っているとき", true],
  ])("ほかのタブから運んだブロックを表のセルへ落としても、選んでいた画像ブロックは動かない: %s", async (_name, leftover) => {
    const editor = await mount(true, [table("t"), image("b-img", "FILE2"), text("b1", "末尾")]);
    stubMediaLoading();
    // 画像を押して選んだまま（画像ブロックが選ばれている）
    selectBlock(editor, "b-img");
    // 前のドラッグの控えが、終わりを取りこぼして残った状態（いま続いているドラッグは無い）
    if (leftover) editor.prosemirrorView.dragging = { slice: Slice.empty, move: true };
    // ほかのタブで、つまみで掴んだブロック（このアプリの印つき。このページではドラッグが始まっていない）
    const data = store({
      "blocknote/html": inBlock("<p>別のタブの文</p>"),
      "text/html": "<p>別のタブの文</p>",
      "text/plain": "別のタブの文",
    });
    setDragMark({ dataTransfer: data } as any, "own");
    await drop(editor, data.data, { pos: cellPos(editor, "t"), at: { x: 0, y: 0 } });
    await afterDropSettles();
    expect(imageBlocksOf(editor)).toEqual(["b-img"]);
    expect(cellImagesOf(editor)).toEqual([]);
    // 落とした中身は入る。残っていた控えは片付く
    expect(json(editor)).toContain("別のタブの文");
    expect(editor.prosemirrorView.dragging).toBeNull();
  });

  it("終わったドラッグの画像の控えが残っていても、外から来たドロップでは使わない", async () => {
    const editor = await mount(true, [table("t"), text("z", "末尾")]);
    stubMediaLoading();
    // 前のドラッグの控えが、終わりを取りこぼして残った状態（いま続いているドラッグは無い）
    setActiveImageDrag({ fileId: "FILE1", name: "図", pos: null, inCell: false, blockId: null });
    try {
      await drop(editor, { "text/plain": "外の文" }, { pos: cellPos(editor, "t"), at: { x: 0, y: 0 } });
      expect(cellImagesOf(editor)).toEqual([]);
      expect(imageBlocksOf(editor)).toEqual([]);
    } finally {
      setActiveImageDrag(null);
    }
  });

  it("セルの画像を掴むと、中身にこのアプリの印が添う（ほかのタブの受け手が確かめる印）", async () => {
    stubMediaLoading();
    const editor = await mount(true, [table("t", [cellImage()]), text("z", "末尾")]);
    const img = await waitFor(() => {
      const el = editor.prosemirrorView.dom.querySelector('[data-test="inline-image"] img');
      expect(el).not.toBeNull();
      return el as HTMLImageElement;
    });
    const data = store();
    await dragStartFrom(img, data);
    const body = data.data[INLINE_IMAGE_DRAG_MIME];
    expect(JSON.parse(body)).toMatchObject({ fileId: "FILE1", name: "図" });
    expect(hasImageDragMark(data as any, body)).toBe(true);
    await dragEndOn(img);
  });
});

describe("ほかのエディタから運んだブロックを、トグルの見出しの上へ落とす", () => {
  /** そのブロックの本体（blockContent）の位置と、その中の文字の位置 */
  const bodyOf = (editor: any, id: string) => {
    let container = -1;
    editor.prosemirrorView.state.doc.descendants((node: any, pos: number) => {
      if (container < 0 && node.type.name === "blockContainer" && node.attrs.id === id) container = pos;
      return container < 0;
    });
    if (container < 0) throw new Error(`block ${id} not found`);
    return { inside: container + 1, pos: container + 2 };
  };
  /** from のブロックを掴んで、into のトグル tg の見出しの上へ重ねてから落とす */
  const dropOnToggle = async (from: any, into: any, grabbed: string) => {
    const { handle, data } = await grabByHandle(from, grabbed);
    const at = bodyOf(into, "tg");
    // 座標 (0, 0) は、jsdom ではエディタの枠の中にあたる（BlockNote の再配送を通らず、実際のブラウザと同じ経路になる）
    await dragOver(into, data.data, { ...at, at: { x: 0, y: 0 } });
    await drop(into, data.data, { pos: at.pos, at: { x: 0, y: 0 } });
    await dragEndOn(handle);
    await afterDropSettles();
  };
  const childrenOf = (editor: any, id: string): string[] => editor.getBlock(id).children.map((b: any) => b.id);

  it("同じ id のブロックがこの文書にあっても、そのブロックは消えない", async () => {
    const from = await mount(true, [text("same", "運ぶ行"), text("a2", "別の行")]);
    const into = await mount(true, [toggle("tg", "トグル"), text("same", "この文書の同じ id の行"), text("z", "末尾")]);
    await dropOnToggle(from, into, "same");
    const texts = textsOf(into).filter(Boolean);
    expect(texts).toContain("この文書の同じ id の行");
    expect(texts).toContain("運ぶ行");
    // トグルの「中」ではなく、前後に入る
    expect(childrenOf(into, "tg")).toEqual([]);
  });

  it("同じ id のブロックが無いときも、落とした中身が入る（何も入らずに終わらない）", async () => {
    const from = await mount(true, [text("other", "運ぶ行")]);
    const into = await mount(true, [toggle("tg", "トグル"), text("z", "末尾")]);
    await dropOnToggle(from, into, "other");
    expect(textsOf(into).filter(Boolean)).toContain("運ぶ行");
    expect(childrenOf(into, "tg")).toEqual([]);
    // 入った写しには、元の文書のブロックの id が付かない
    expect(flat(into.document).map((b: any) => b.id)).not.toContain("other");
  });

  it("他人の中身を描く画面から運んだ MCP の画面は、門が付く（関所を通る）", async () => {
    const shared = await mount(false, [panel("p"), text("s2", "他人の行")]);
    const into = await mount(true, [toggle("tg", "トグル"), text("z", "末尾")]);
    await dropOnToggle(shared, into, "p");
    expect(gatesOf(into)).toEqual(["ai"]);
  });

  it("同じエディタの中で掴んだブロックは、今までどおりトグルの中へ入る", async () => {
    const editor = await mount(true, [toggle("tg", "トグル"), text("m1", "動かす行"), text("z", "末尾")]);
    await dropOnToggle(editor, editor, "m1");
    expect(childrenOf(editor, "tg")).toEqual(["m1"]);
    expect(editor.document.map((b: any) => b.id)).toEqual(["tg", "z"]);
  });

  it("文字を選んで掴んだドラッグ（途中から途中までの切り出し）は、元の決め方のまま（文の途中を示す）", async () => {
    const editor = await mount(true, [toggle("tg", "トグルの見出し"), text("z", "末尾")]);
    const view = editor.prosemirrorView;
    const { pos } = bodyOf(editor, "tg");
    const carried = Fragment.from(view.state.doc.nodeAt(bodyOf(editor, "z").inside - 1));
    const given = { pos, orientation: "inline" } as const;
    const hook = withForeignBlocksBetween(((ctx: any) => ctx.defaultPosition) as any, () => false);
    const over = (slice: Slice) => {
      view.dragging = { slice, move: false };
      view.posAtCoords = () => ({ pos, inside: -1 });
      return hook({ editor, view, event: { clientX: 0, clientY: 0 }, defaultPosition: given } as any);
    };
    try {
      expect(over(new Slice(carried, 2, 2))).toBe(given);
      // ブロックを丸ごと掴んだ形は、ブロックの間へ
      expect(over(new Slice(carried, 0, 0))).toMatchObject({ orientation: "block-horizontal" });
    } finally {
      view.dragging = null;
    }
  });

  it("線を出す位置は、見出しの文字の位置から見て、いちばん近いブロックの間になる", async () => {
    const editor = await mount(true, [toggle("tg", "トグルの見出し"), text("z", "末尾")]);
    const doc = editor.prosemirrorView.state.doc;
    const { inside, pos } = bodyOf(editor, "tg");
    const container = inside - 1;
    const block = doc.nodeAt(container);
    const carried = Fragment.from(doc.nodeAt(bodyOf(editor, "z").inside - 1));
    // 見出しの前半に重ねると前、後半に重ねると後ろ（ProseMirror が落とす位置を決める手順と同じ）
    expect(betweenBlocksPoint(doc, pos, carried)).toBe(container);
    expect(betweenBlocksPoint(doc, container + block.nodeSize - 2, carried)).toBe(container + block.nodeSize);
  });
});

describe("自分のノートの中のつまみのドラッグ（座標で決める受け口: 引用への合流・段組み）", () => {
  // 座標で決める受け口は、要素の矩形と「その座標にある要素」を読む。jsdom は配置を持たないので差し替える。
  // 座標をエディタの枠の中に置くので、BlockNote の再配送を通らず、実際のブラウザと同じ経路になる
  const BOX = { left: 0, top: 0, right: 600, bottom: 100, width: 600, height: 100, x: 0, y: 0, toJSON: () => ({}) };
  const dropOnBody = async (editor: any, grabbed: string, targetId: string, x: number) => {
    const view = editor.prosemirrorView;
    const body = view.dom.querySelector(`[data-id="${targetId}"] .bn-block-content`) as HTMLElement;
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(BOX as DOMRect);
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(body);
    view.coordsAtPos = () => ({ left: 0, right: 10, top: 40, bottom: 60 });
    try {
      const { handle, data } = await grabByHandle(editor, grabbed);
      await drop(editor, data.data, { pos: posBefore(editor, targetId) + 2, at: { x, y: 50 } });
      await dragEndOn(handle);
      await afterDropSettles();
    } finally {
      rect.mockRestore();
      hit.mockRestore();
    }
  };

  it("引用の本体へ落とすと、行として引用の中へ入る（元のブロックは消える）", async () => {
    const editor = await mount(true, [quote("q", "引用"), text("m1", "動かす行"), text("z", "末尾")]);
    await dropOnBody(editor, "m1", "q", 300);
    expect(editor.document.map((b: any) => b.id)).toEqual(["q", "z"]);
    expect(JSON.stringify(editor.getBlock("q").content)).toContain("動かす行");
  });

  it("ブロックの右端へ落とすと、2 つのブロックが段組みになる", async () => {
    const editor = await mount(true, [text("m1", "左になる行"), text("m2", "右へ動かす行"), text("z", "末尾")]);
    await dropOnBody(editor, "m2", "m1", 590);
    expect(types(editor).filter((t) => t === "columnList" || t === "column")).toEqual(["columnList", "column", "column"]);
    // id はそのまま（動かしただけ）
    expect(flat(editor.document).map((b: any) => b.id)).toEqual(expect.arrayContaining(["m1", "m2", "z"]));
    expect(textsOf(editor).filter(Boolean)).toEqual(["左になる行", "右へ動かす行", "末尾"]);
  });
});
