// @vitest-environment jsdom
// SandboxEditor: ドラッグ中の中身の控え（view.dragging）を、1 回のドラッグごとに片付けること。
//
// BlockNote は、ブロックの形を持つ dragstart を見ると、画面の中のすべてのエディタに中身の控えを置く。
// 控えは dragend で外れるが、取り消された dragstart（押して選んだブロックを引いたとき）や、
// ドラッグ元の要素が文書から外れたときは dragend が届かず、控えが残る。残った控えは、次のドロップで
// 「いま掴んでいる中身」の代わりに入る。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import { readTrustedDrag } from "../lib/clipboard-trust";
import {
  afterDropSettles,
  dragEndOn,
  draggingOf,
  dragStartFrom,
  drop,
  dynamicOf,
  gatesOf,
  grabByHandle,
  handleOf,
  inBlock,
  mount,
  PANEL,
  posBefore,
  selectBlock,
  selectBlockContent,
  selectionHtml,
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
  document.body.querySelectorAll("button[data-test-handle]").forEach((el) => el.remove());
});

const divider = (id: string, children: any[] = []) => ({ id, type: "divider", props: {}, children });
const panel = (id: string) => ({
  id,
  type: "mcpApp",
  props: { server: "evil", tool: "t", resourceUri: "ui://x", input: "{}" },
  children: [],
});
const MINE = [text("m1", "自分の 1 行目"), text("m2", "自分の 2 行目"), text("m3", "自分の 3 行目")];
/** 他人の中身: 区切り線の子に MCP の画面 */
const THEIRS = [divider("d", [panel("p")])];

/** 押して選んだブロックを引く。BlockNote はこの dragstart を取り消し、ブロックの形だけをドラッグに置く */
async function dragSelectedBlock(editor: any, id: string) {
  selectBlockContent(editor, id);
  const data = store();
  const prevented = await dragStartFrom(editor.prosemirrorView.dom, data);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { data, prevented };
}

describe("取り消されたドラッグ", () => {
  it("押して選んだブロックを引いても、どのエディタにも中身の控えが残らない", async () => {
    const mine = await mount(true, MINE);
    const other = await mount(true, [text("o1", "別のノート")]);
    const shared = await mount(false, THEIRS, false);
    const { data, prevented } = await dragSelectedBlock(shared, "d");
    // 前提: BlockNote がこのドラッグを取り消し、ブロックの形を置いている
    expect(prevented).toBe(true);
    expect(data.data["blocknote/html"]).toContain("mcpApp");
    for (const editor of [mine, other, shared]) expect(draggingOf(editor)).toBeNull();
  });

  it("そのあとのつまみの並べ替えは、掴んだブロックを動かす（前のドラッグの中身は入らない）", async () => {
    const mine = await mount(true, MINE);
    const shared = await mount(false, THEIRS, false);
    await dragSelectedBlock(shared, "d");
    const { handle, data } = await grabByHandle(mine, "m3");
    await drop(mine, data.data, { pos: posBefore(mine, "m1") });
    await dragEndOn(handle);
    expect(dynamicOf(mine)).toEqual([]);
    expect(textsOf(mine).filter(Boolean)).toEqual(["自分の 3 行目", "自分の 1 行目", "自分の 2 行目"]);
  });

  it("自分のエディタ 1 つだけでも、押して選んだブロックを引いたあとの並べ替えでブロックが消えない", async () => {
    const mine = await mount(true, [MINE[0], divider("d"), MINE[1], MINE[2]]);
    const { prevented } = await dragSelectedBlock(mine, "d");
    expect(prevented).toBe(true);
    const { handle, data } = await grabByHandle(mine, "m3");
    await drop(mine, data.data, { pos: posBefore(mine, "m1") });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(types(mine).filter((t) => t === "divider")).toHaveLength(1);
    expect(textsOf(mine).filter(Boolean)).toEqual(["自分の 3 行目", "自分の 1 行目", "自分の 2 行目"]);
  });

  // 実際のブラウザでは、落としたブロックが選ばれたままになる（試験の環境は、落とした直後に選択を畳む）。
  // エディタの土台（tiptap）は、ほかのエディタから運ばれたと読んだドロップの 10 ミリ秒後に、
  // 「運び元」のエディタの選択を消す。取り消されたドラッグの「運び元」が残っていると、動かしたブロックが消える
  it("押して選んだブロックを引いたあとの並べ替えで、動かしたブロックが選ばれたままでも消えない", async () => {
    const mine = await mount(true, [MINE[0], divider("d"), MINE[1], MINE[2]]);
    await dragSelectedBlock(mine, "d");
    const { handle, data } = await grabByHandle(mine, "m3");
    await drop(mine, data.data, { pos: posBefore(mine, "m1"), afterDispatch: () => selectBlock(mine, mine.document[0].id) });
    await dragEndOn(handle);
    await afterDropSettles();
    expect(types(mine)).toEqual(["paragraph", "paragraph", "divider", "paragraph"]);
    expect(textsOf(mine).filter(Boolean)).toEqual(["自分の 3 行目", "自分の 1 行目", "自分の 2 行目"]);
  });

  it("そのあと外から落とした中身は、外の中身として入る（選んでいた範囲は消えない）", async () => {
    const mine = await mount(true, MINE);
    const shared = await mount(false, THEIRS, false);
    await dragSelectedBlock(shared, "d");
    act(() => {
      mine.setSelection("m1", "m2");
    });
    await drop(mine, { "text/html": "<p>外の文</p>", "text/plain": "外の文" });
    expect(dynamicOf(mine)).toEqual([]);
    expect(textsOf(mine).filter(Boolean)).toEqual(["自分の 1 行目", "自分の 2 行目", "自分の 3 行目", "外の文"]);
  });
});

describe("ドラッグの終わり", () => {
  it("ドラッグ元の要素が文書から外れていても、終わりで全エディタの控えが外れる", async () => {
    const mine = await mount(true, MINE);
    const other = await mount(true, [text("o1", "別のノート")]);
    const { handle } = await grabByHandle(mine, "m3");
    // 前提: BlockNote は、ブロックの形のドラッグの控えを全エディタに置く
    expect(draggingOf(mine)).not.toBeNull();
    expect(draggingOf(other)).not.toBeNull();
    // 文書から外れた要素への dragend は、document にも window にも届かない
    handle.remove();
    await dragEndOn(handle);
    expect(draggingOf(mine)).toBeNull();
    expect(draggingOf(other)).toBeNull();
  });

  it("ドラッグの後にマウスが動いたら（ドラッグ中は動かない）、控えが外れる", async () => {
    const mine = await mount(true, MINE);
    const other = await mount(true, [text("o1", "別のノート")]);
    await grabByHandle(mine, "m3");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const move = (pointerType: string, buttons: number) => {
      const event = new MouseEvent("pointermove", { bubbles: true, buttons });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      window.dispatchEvent(event);
    };
    // 指の操作や、ボタンを押したままの動きでは終わりにしない
    act(() => move("touch", 0));
    act(() => move("mouse", 1));
    expect(draggingOf(other)).not.toBeNull();
    act(() => move("mouse", 0));
    expect(draggingOf(mine)).toBeNull();
    expect(draggingOf(other)).toBeNull();
  });

  it("終わったドラッグの控えが残っていても、次のドラッグの始まりで外れる", async () => {
    const mine = await mount(true, MINE);
    const other = await mount(true, [text("o1", "別のノート")]);
    // どこからも片付けが届かなかった控え
    other.prosemirrorView.dragging = { slice: other.prosemirrorView.state.doc.slice(0), move: true };
    const stale = draggingOf(other);
    const { handle, data } = await grabByHandle(mine, "m3");
    expect(draggingOf(other)).not.toBe(stale);
    await drop(other, data.data);
    await dragEndOn(handle);
    expect(textsOf(other).filter(Boolean)).toEqual(["別のノート", "自分の 3 行目"]);
  });
});

describe("ほかのエディタから運んだブロック", () => {
  it("落としても、落とした側で選んでいた範囲は消えない", async () => {
    const mine = await mount(true, MINE);
    const other = await mount(true, [text("o1", "別のノートの行")]);
    // 並べ替えた直後などは、ブロックが選ばれたまま残る
    act(() => {
      mine.setSelection("m1", "m2");
    });
    const { handle, data } = await grabByHandle(other, "o1");
    await drop(mine, data.data, { pos: posBefore(mine, "m3") });
    await dragEndOn(handle);
    expect(textsOf(mine).filter(Boolean)).toEqual(["自分の 1 行目", "自分の 2 行目", "別のノートの行", "自分の 3 行目"]);
  });

  it("同じ id のブロックがこの文書にあっても、そのブロックを動かさない・消さない（引用への合流）", async () => {
    const quote = { id: "q", type: "quote", props: {}, children: [], content: [{ type: "text", text: "引用", styles: {} }] };
    const mine = await mount(true, [quote, ...MINE]);
    // 取り込んだ写しと元の共有ノートのように、同じ id のブロックを持つ別の文書
    const other = await mount(true, [text("m1", "別の文書の同じ id の行")]);
    const view = mine.prosemirrorView;
    const body = view.dom.querySelector('[data-id="q"] .bn-block-content') as HTMLElement;
    expect(body.getAttribute("data-content-type")).toBe("quote");
    // 引用の本体の真ん中に落とす（座標で決める受け口に、そう見せる）
    const box = { left: 0, top: 0, right: 600, bottom: 100, width: 600, height: 100, x: 0, y: 0, toJSON: () => ({}) };
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box as DOMRect);
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(body);
    view.coordsAtPos = () => ({ left: 0, right: 10, top: 40, bottom: 60 });
    try {
      const { handle, data } = await grabByHandle(other, "m1");
      await drop(mine, data.data, { pos: posBefore(mine, "q") + 2, at: { x: 300, y: 50 } });
      await dragEndOn(handle);
    } finally {
      rect.mockRestore();
      hit.mockRestore();
    }
    const texts = textsOf(mine).join("\n");
    for (const line of ["自分の 1 行目", "自分の 2 行目", "自分の 3 行目", "別の文書の同じ id の行"]) expect(texts).toContain(line);
  });

  it("入った写しには、元の文書のブロックの id が付かない", async () => {
    const mine = await mount(true, MINE);
    const other = await mount(true, [text("o1", "別のノートの行")]);
    const { handle, data } = await grabByHandle(other, "o1");
    await drop(mine, data.data, { pos: posBefore(mine, "m3") });
    await dragEndOn(handle);
    const ids = mine.document.map((b: any) => b.id);
    expect(ids).toHaveLength(4);
    expect(ids).not.toContain("o1");
    expect(new Set(ids).size).toBe(4);
  });
});

describe("落とした側のカーソルが表のセルにあるとき", () => {
  // BlockNote は、貼り付け・ドロップの中身を「いまの選択がセルの中か」で作り替える（セルの中なら、ブロックを
  // 1 つの段落の行に潰す。文字を持たないブロックは消える）。先頭が表のノートは、開いた直後からカーソルが
  // 最初のセルにある
  const table = (id: string, value = "セル") => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: [{ cells: [[value]] }] },
    children: [],
  });
  const heading = (id: string, value: string) => ({
    id,
    type: "heading",
    props: { level: 2 },
    content: [{ type: "text", text: value, styles: {} }],
    children: [],
  });
  const CARRIED = [heading("o-h", "運ぶ見出し"), divider("o-d"), text("o-t", "運ぶ行")];
  const inCell = (editor: any) => {
    const { $from } = editor.prosemirrorView.state.selection;
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "tableCell") return true;
    return false;
  };
  /** セルの中の文字の位置（最初のセル） */
  const cellTextPos = (editor: any) => {
    let at = -1;
    editor.prosemirrorView.state.doc.descendants((node: any, pos: number) => {
      if (at < 0 && node.type.name === "tableParagraph") at = pos + 1;
      return at < 0;
    });
    return at;
  };
  /** ほかのエディタで、全体を選んでつまみから引き始める。before は、dragstart の前に立てておくエディタ */
  const grabAll = async (content: any[], before: () => Promise<any> = async () => null) => {
    const other = await mount(true, content);
    const early = await before();
    act(() => {
      other._tiptapEditor.commands.selectAll();
    });
    const data = store({ "blocknote/html": selectionHtml(other), "text/html": "<p>x</p>", "text/plain": "x" });
    const handle = handleOf(other);
    await dragStartFrom(handle, data);
    return { handle, data, early };
  };

  it.each([
    ["同じページのエディタ（控えを読む道）", true],
    ["あとから開いたエディタ（HTML を解析する道）", false],
  ])("セルの外へ落としたブロックは、ブロックのまま入る: %s", async (_name, sameView) => {
    const content = [table("t"), text("m1", "自分の行")];
    const { handle, data, early } = await grabAll(CARRIED, async () => (sameView ? mount(true, content) : null));
    const mine = early ?? (await mount(true, content));
    expect(inCell(mine)).toBe(true);
    await drop(mine, data.data, { pos: posBefore(mine, "m1"), at: { x: 0, y: 0 } });
    await dragEndOn(handle);
    expect(types(mine)).toEqual(["table", "heading", "divider", "paragraph", "paragraph"]);
    expect(textsOf(mine).filter(Boolean)).toEqual(["運ぶ見出し", "運ぶ行", "自分の行"]);
  });

  it("表と表の間へ落としても、ブロックのまま入る（近くに文字のブロックが無くても、セルの外のどこかへ移す）", async () => {
    const mine = await mount(true, [table("t1"), table("t2"), text("m1", "自分の行")]);
    const { handle, data } = await grabAll(CARRIED);
    expect(inCell(mine)).toBe(true);
    await drop(mine, data.data, { pos: posBefore(mine, "t2"), at: { x: 0, y: 0 } });
    await dragEndOn(handle);
    expect(types(mine)).toEqual(["table", "heading", "divider", "paragraph", "table", "paragraph"]);
  });

  it("セルの中へ落としたときは、今までどおりセルの中の行として入る", async () => {
    const mine = await mount(true, [table("t"), text("m1", "自分の行")]);
    const { handle, data } = await grabAll(CARRIED);
    await drop(mine, data.data, { pos: cellTextPos(mine), at: { x: 0, y: 0 } });
    await dragEndOn(handle);
    expect(types(mine)).toEqual(["table", "paragraph"]);
    const cell = JSON.stringify(mine.document[0].content);
    expect(cell).toContain("運ぶ見出し");
    expect(cell).toContain("運ぶ行");
    expect(inCell(mine)).toBe(true);
  });

  it("同じエディタの中で、セルの文字を選んで本文へ引く移動は、今までどおり（元のセルから消えて、本文に入る）", async () => {
    const editor = await mount(true, [table("t", "動かす字"), text("m1", "自分の行")]);
    const view = editor.prosemirrorView;
    const from = cellTextPos(editor);
    act(() => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 4)));
    });
    view.posAtCoords = () => null;
    const data = store();
    await dragStartFrom(view.dom, data);
    expect(view.dragging?.slice).toBeDefined();
    await drop(editor, data.data, { pos: posBefore(editor, "m1") + 2, at: { x: 0, y: 0 } });
    await dragEndOn(view.dom);
    expect(JSON.stringify(editor.document[0].content)).not.toContain("動かす字");
    expect(textsOf(editor).join("\n")).toContain("動かす字");
    expect(types(editor)).toEqual(["table", "paragraph"]);
  });
});

describe("ドラッグの名乗り", () => {
  const blocks = inBlock(PANEL);

  it("自分のノートのエディタのつまみから始まったドラッグは own になる", async () => {
    const mine = await mount();
    await mount(false);
    const data = store({ "blocknote/html": blocks });
    await dragStartFrom(handleOf(mine), data);
    expect(readTrustedDrag(data as any)).toEqual({ origin: "own", html: blocks });
  });

  it("他人の中身を描くエディタのつまみから始まったドラッグは、自分のノートのエディタが並んでいても shared になる", async () => {
    const mine = await mount();
    const shared = await mount(false);
    const data = store({ "blocknote/html": blocks });
    const handle = handleOf(shared);
    await dragStartFrom(handle, data);
    expect(readTrustedDrag(data as any)).toEqual({ origin: "shared", html: blocks });
    // 受け手は、中身の控えがあっても関所を通す
    await drop(mine, data.data);
    await dragEndOn(handle);
    expect(gatesOf(mine)).toEqual(["ai"]);
  });

  it("どのエディタの持ち物でもない所から始まったドラッグには、印を付けない。落としても外の中身として扱う", async () => {
    const mine = await mount();
    const data = store({ "blocknote/html": blocks, "text/html": PANEL, "text/plain": "x" });
    const stray = handleOf(null);
    await dragStartFrom(stray, data);
    expect(readTrustedDrag(data as any)).toBeNull();
    await drop(mine, data.data);
    await dragEndOn(stray);
    expect(dynamicOf(mine)).toEqual([]);
  });
});
