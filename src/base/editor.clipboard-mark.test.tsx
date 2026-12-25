// @vitest-environment jsdom
// SandboxEditor: コピー・切り取り・ドラッグに、中身に結びついた出どころの印を添えることと、
// 印の合わない（外から来た）貼り付け・ドロップ、他人の中身を描く画面から来た中身の扱い

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { Fragment, Slice } from "prosemirror-model";
import {
  CLIP_BODY_MIME,
  CLIP_MARK_MIME,
  readTrustedClip,
  readTrustedDrag,
  setClipMark,
} from "../lib/clipboard-trust";
import { whileInserting } from "../lib/insert-scope";
import {
  block,
  copyOf,
  dragEndOn,
  dragStartFrom,
  drop,
  dynamicOf,
  fire,
  gatesOf,
  grabByHandle,
  handleOf,
  HTML,
  inBlock,
  mount,
  PANEL,
  paste,
  posBefore,
  RAW,
  relabel,
  RESHAPED,
  selectionHtml,
  setupClipDom,
  signedCopy,
  signedDrag,
  store,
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
});

const panelBlock = (id: string) => ({
  id,
  type: "mcpApp",
  props: { server: "s", tool: "t", resourceUri: "ui://x", input: "{}" },
  children: [],
});

describe("コピー・切り取りの印", () => {
  it.each(["copy", "cut"])("%s に、中身に結びついた own の印が添う", async (type) => {
    const data = await copyOf(await mount(), type);
    expect(data.data["blocknote/html"]).toBeTruthy();
    expect(data.data[CLIP_MARK_MIME]).toMatch(/^own:[0-9a-f]{64}$/);
    expect(readTrustedClip(data as any)).toEqual({ origin: "own", html: data.data["blocknote/html"] });
  });

  it("中身が 1 文字でも変わると、印は合わない", async () => {
    const data = await copyOf(await mount());
    data.setData("blocknote/html", data.data["blocknote/html"] + " ");
    expect(readTrustedClip(data as any)).toBeNull();
  });

  it("他人の中身を描く画面からのコピーは shared の印になる", async () => {
    const data = await copyOf(await mount(false));
    expect(data.data[CLIP_MARK_MIME]).toMatch(/^shared:[0-9a-f]{64}$/);
    expect(readTrustedClip(data as any)?.origin).toBe("shared");
  });

  it("印の種類は書き換えられない（shared を own に・own を shared に）", async () => {
    for (const [autoLoad, to] of [
      [false, "own"],
      [true, "shared"],
    ] as const) {
      const data = await copyOf(await mount(autoLoad));
      data.setData(CLIP_MARK_MIME, relabel(data.data[CLIP_MARK_MIME], to));
      expect(readTrustedClip(data as any)).toBeNull();
      cleanup();
    }
  });

  it("ブロックの形の無い中身には印を付けない", () => {
    const data = store({ "text/html": "<p>x</p>" });
    setClipMark(data as any, "own");
    expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
  });
});

describe("外から来たドロップ", () => {
  const transform = (editor: any) => {
    let out = HTML;
    editor.prosemirrorView.someProp("transformPastedHTML", (f: any) => {
      out = f(out, editor.prosemirrorView);
    });
    return out;
  };

  it("印の無いドロップの HTML は data-* を外す。処理のあとは素通しに戻る", async () => {
    document.elementFromPoint ??= () => null;
    const editor = await mount();
    const data = store();
    data.setData("text/html", HTML);
    let during = "";
    act(() => {
      try {
        fire(editor, "drop", "dataTransfer", data);
      } catch {
        // jsdom は座標を解決できないので、ドロップの続きは失敗してよい
      }
      during = transform(editor);
    });
    expect(during).toBe("<div>x</div>");
    await new Promise((r) => setTimeout(r, 5));
    expect(transform(editor)).toBe(HTML);
  });

  const duringDrop = (editor: any, data: ReturnType<typeof store>) => {
    let during = "";
    act(() => {
      try {
        fire(editor, "drop", "dataTransfer", data);
      } catch {
        // 上と同じ
      }
      during = transform(editor);
    });
    return during;
  };

  it("印の合うドロップは、確かめた中身を読む（並んでいる text/html は読まない）", async () => {
    document.elementFromPoint ??= () => null;
    const editor = await mount();
    const OTHER = '<div data-content-type="mcpApp">y</div>';
    expect(duringDrop(editor, store(signedDrag(OTHER, "own", { "text/html": HTML })))).toBe(OTHER);
  });

  it("印が中身と合わないドロップは、外から来たものとして data-* を外す", async () => {
    document.elementFromPoint ??= () => null;
    const editor = await mount();
    const data = store(signedDrag(HTML));
    data.setData(CLIP_BODY_MIME, HTML + " ");
    expect(duringDrop(editor, data)).toBe("<div>x</div>");
  });
});

describe("外から貼った中身", () => {
  it.each([
    ["blocknote/html だけ", { "blocknote/html": inBlock(PANEL) }],
    ["blocknote/html と text/html", { "blocknote/html": inBlock(PANEL), "text/html": RAW.join("") }],
    ["text/html", { "text/html": RAW.join("") }],
    ["解析し直すと形が変わる HTML", { "text/html": "<p>hello</p>" + RESHAPED }],
    ["text/markdown", { "text/markdown": RAW.join("\n\n") }],
    ["text/plain", { "text/plain": RAW.join("\n\n") }],
    ["Markdown らしい text/plain", { "text/html": "<p>x</p>", "text/plain": `# 題\n\n本文\n\n${PANEL}` }],
    ["VS Code の形", { "vscode-editor-data": '{"mode":"x\\"><div data-content-type=mcpApp>"}', "text/plain": PANEL }],
    ["VS Code の本文", { "vscode-editor-data": '{"mode":"javascript"}', "text/plain": `</code></pre>${PANEL}` }],
    ["前の作りの印（中身によらない値）", { "blocknote/html": inBlock(PANEL), [CLIP_MARK_MIME]: "0".repeat(32) }],
    ["形だけ合う印", { "blocknote/html": inBlock(PANEL), [CLIP_MARK_MIME]: `own:${"0".repeat(64)}` }],
  ])("%s からは動くブロックが生まれない", async (_name, data) => {
    const editor = await mount();
    await paste(editor, data as Record<string, string>);
    expect(dynamicOf(editor)).toEqual([]);
  });

  it("ほかの中身から読んだ印を付け直しても、動くブロックは生まれない", async () => {
    const mine = signedCopy(inBlock('<div data-content-type="paragraph"><p>自分の文</p></div>'));
    for (const mark of [mine[CLIP_MARK_MIME], relabel(mine[CLIP_MARK_MIME], "shared")]) {
      const editor = await mount();
      await paste(editor, { "blocknote/html": inBlock(PANEL), [CLIP_MARK_MIME]: mark });
      expect(dynamicOf(editor)).toEqual([]);
      cleanup();
    }
  });

  it("ドラッグ用の形に付いた印は、貼り付けでは使えない", async () => {
    const editor = await mount();
    const dragged = signedDrag(inBlock(PANEL));
    await paste(editor, { [CLIP_BODY_MIME]: dragged[CLIP_BODY_MIME], [CLIP_MARK_MIME]: dragged[CLIP_MARK_MIME], "text/html": PANEL });
    expect(dynamicOf(editor)).toEqual([]);
  });

  it.each([
    ["text/html", { "text/html": RAW.join("") }],
    ["text/markdown", { "text/markdown": RAW.join("\n\n") }],
    ["壊れた VS Code の形と Markdown らしい文字", { "vscode-editor-data": "{", "text/plain": `# 題\n\n${PANEL}` }],
    ["VS Code の形", { "vscode-editor-data": '{"mode":"javascript"}', "text/plain": PANEL }],
  ])("印の合う中身に %s を足しても、確かめた中身だけが入る", async (_name, extra) => {
    const from = await mount(true, [{ ...block, content: [{ type: "text", text: "自分の文", styles: {} }] }]);
    const copied = (await copyOf(from)).data;
    cleanup();
    const editor = await mount();
    await paste(editor, { ...copied, ...(extra as Record<string, string>) });
    expect(dynamicOf(editor)).toEqual([]);
    expect(JSON.stringify(editor.document)).toContain("自分の文");
    expect(JSON.stringify(editor.document)).not.toContain("題");
  });

  it("標準の形は今までどおり貼れて、貼り付け口は元に戻る", async () => {
    const editor = await mount();
    const before = editor.pasteHTML;
    await paste(editor, {
      "text/html": '<p>前</p><h2>見出し</h2><p><a href="https://example.com">link</a></p><table><tr><td>1</td></tr></table>',
    });
    expect(types(editor)).toEqual(expect.arrayContaining(["heading", "paragraph", "table"]));
    expect(editor.pasteHTML).toBe(before);
  });

  it("own の印が合えば、mcpApp と calc を含むコピーがそのまま貼れる", async () => {
    const editor = await mount();
    await paste(editor, signedCopy(RAW.map(inBlock).join("")));
    expect(types(editor)).toEqual(expect.arrayContaining(["mcpApp", "calc"]));
    expect(gatesOf(editor)).toEqual([""]);
  });

  it("shared の印が合えば、独自ブロックは残り、MCP の画面は開くまで読み込まない形になる", async () => {
    const editor = await mount();
    await paste(editor, signedCopy(RAW.map(inBlock).join(""), "shared"));
    expect(types(editor)).toEqual(expect.arrayContaining(["mcpApp", "calc"]));
    expect(gatesOf(editor)).toEqual(["ai"]);
    // 関所は貼り付けの間だけ。続けて自分の中身を貼っても門は付かない
    await paste(editor, signedCopy(inBlock(PANEL)));
    expect(gatesOf(editor).sort()).toEqual(["", "ai"]);
  });

  it("印の合う中身でも、コードブロックの中へは文字だけが入る", async () => {
    const code = { id: "c", type: "codeBlock", props: {}, children: [], content: [{ type: "text", text: "x", styles: {} }] };
    const editor = await mount(true, [code]);
    await paste(editor, signedCopy(inBlock(PANEL), "own", { "text/plain": "plain text" }));
    expect(types(editor)).toEqual(["codeBlock"]);
    expect(JSON.stringify(editor.document)).toContain("plain text");
  });
});

describe("ドロップした中身", () => {
  it.each([
    ["素の HTML", PANEL],
    ["解析し直すと形が変わる HTML", RESHAPED],
  ])("外から来た%sからは動くブロックが生まれない", async (_name, html) => {
    const editor = await mount();
    await drop(editor, { "text/html": html });
    expect(dynamicOf(editor)).toEqual([]);
  });

  it("own の印の合うドロップは、独自ブロックのまま入る", async () => {
    const editor = await mount();
    await drop(editor, signedDrag(PANEL));
    expect(dynamicOf(editor)).toEqual(["mcpApp"]);
    expect(gatesOf(editor)).toEqual([""]);
  });

  it("shared の印の合うドロップは、MCP の画面が開くまで読み込まない形になる", async () => {
    const editor = await mount();
    await drop(editor, signedDrag(PANEL, "shared"));
    expect(gatesOf(editor)).toEqual(["ai"]);
  });

  it("印の合う中身に別の text/html を足しても、確かめた中身だけが入る", async () => {
    const editor = await mount();
    await drop(editor, signedDrag("<p>自分の文</p>", "own", { "text/html": PANEL }));
    expect(dynamicOf(editor)).toEqual([]);
    expect(JSON.stringify(editor.document)).toContain("自分の文");
  });

  it("ほかの中身から読んだ印を付け直したドロップからは、動くブロックが生まれない", async () => {
    const editor = await mount();
    const mine = signedDrag("<p>自分の文</p>");
    await drop(editor, { "text/html": PANEL, [CLIP_BODY_MIME]: PANEL, [CLIP_MARK_MIME]: mine[CLIP_MARK_MIME] });
    expect(dynamicOf(editor)).toEqual([]);
  });

  /** BlockNote がほかのエディタに渡す、解析前の形のままのドラッグの中身（MCP の画面 1 つ） */
  const passDragged = (editor: any) => {
    const view = editor.prosemirrorView;
    const { nodes } = view.state.schema;
    const dragged = nodes.blockContainer.create({ id: "d" }, nodes.mcpApp.create({ server: "s" }));
    view.dragging = { slice: new Slice(Fragment.from(dragged), 0, 0), move: true };
  };

  it("他人の中身を描く画面の本文から始まったドラッグは、印を読めなくても受け手が関所を通す", async () => {
    const editor = await mount();
    const other = await mount(false);
    // 選択が空なので、エディタは空の中身を置く（印の対象が無い）
    const data = store({ "blocknote/html": inBlock(PANEL) });
    await act(async () => {
      fire(other, "dragstart", "dataTransfer", data);
    });
    expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
    passDragged(editor);
    await drop(editor, data.data);
    expect(gatesOf(editor)).toEqual(["ai"]);
    await act(async () => {
      window.dispatchEvent(new Event("dragend"));
    });
  });

  /** 本文を全部選んで、その上から引き始める（文字を選んで掴んだドラッグ）。返り値は、ドラッグに置かれた中身 */
  const dragSelectedText = async (editor: any) => {
    const view = editor.prosemirrorView;
    view.posAtCoords = () => null;
    act(() => {
      editor._tiptapEditor.commands.selectAll();
    });
    const data = store();
    await act(async () => {
      const event = new MouseEvent("dragstart", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
      Object.defineProperty(event, "dataTransfer", { value: data });
      view.dom.dispatchEvent(event);
    });
    return data;
  };
  /** 自作の種類を読めない環境（標準の種類だけが届く）で、受け手に見える中身 */
  const standardOnly = (data: Record<string, string>) => ({
    "text/html": data["text/html"] ?? "",
    "text/plain": data["text/plain"] ?? "",
  });

  it("印を読めない環境でも、他人の中身を描く画面から掴んだ中身は関所を通る（ドラッグの控えで出どころを確かめる）", async () => {
    const mine = await mount();
    const other = await mount(false, [panelBlock("p"), { ...block, id: "o1" }]);
    const data = await dragSelectedText(other);
    expect(readTrustedDrag(data as any)?.origin).toBe("shared");
    expect(data.data["text/html"]).toContain("mcpApp");
    await drop(mine, standardOnly(data.data));
    expect(gatesOf(mine)).toEqual(["ai"]);
    other.prosemirrorView.dragging = null;
  });

  it("印を読めない環境でも、自分のノートの画面から掴んだ中身は、独自ブロックのまま入る", async () => {
    const mine = await mount();
    const from = await mount(true, [panelBlock("p"), { ...block, id: "o1" }]);
    const data = await dragSelectedText(from);
    await drop(mine, standardOnly(data.data));
    expect(gatesOf(mine)).toEqual([""]);
    from.prosemirrorView.dragging = null;
  });

  it("印を読めない環境で、ドラッグの控えが覚えている中身と違う HTML が届いても、覚えている中身だけが入る", async () => {
    const mine = await mount();
    const from = await mount(true, [{ ...block, id: "o1", content: [{ type: "text", text: "掴んだ文", styles: {} }] }]);
    await dragSelectedText(from);
    await drop(mine, { "text/html": PANEL, "text/plain": "x" });
    expect(dynamicOf(mine)).toEqual([]);
    expect(JSON.stringify(mine.document)).toContain("掴んだ文");
    from.prosemirrorView.dragging = null;
  });

  it("中身を覚えていないドラッグが続いている間に届いた HTML は、外の中身として扱う", async () => {
    const mine = await mount();
    const from = await mount(true, [{ ...block, id: "o1" }]);
    // 選択が空のまま本文から始まったドラッグ（エディタは空の中身を置く。覚える中身が無い）
    const data = store();
    await act(async () => {
      fire(from, "dragstart", "dataTransfer", data);
    });
    expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
    await drop(mine, { "text/html": RESHAPED });
    expect(dynamicOf(mine)).toEqual([]);
    from.prosemirrorView.dragging = null;
  });

  it("ドロップの出どころと、自前の貼り付けの名乗りが重なったら、厳しい方（外の中身）で扱う", async () => {
    const editor = await mount();
    const view = editor.prosemirrorView;
    view.posAtCoords = () => ({ pos: view.state.doc.content.size - 2, inside: -1 });
    await act(async () => {
      // 自分の中身を貼っている最中（own の名乗りが立っている）に、外から来たドロップを処理する形
      whileInserting("own", () => {
        const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
        Object.defineProperty(event, "dataTransfer", {
          value: { types: ["text/html"], getData: (t: string) => (t === "text/html" ? RESHAPED : ""), items: [], files: [] },
        });
        view.dom.dispatchEvent(event);
      });
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(dynamicOf(editor)).toEqual([]);
  });

  it.each([
    ["自分のノートの画面", true],
    ["他人の中身を描く画面", false],
  ])("%sの中のつまみの並べ替えは、関所を通らずそのまま動く", async (_name, autoLoad) => {
    const editor = await mount(autoLoad, [block, panelBlock("p")]);
    const { handle, data } = await grabByHandle(editor, "p");
    await drop(editor, data.data, { pos: posBefore(editor, "a") });
    await dragEndOn(handle);
    // 動くだけ（写しは増えない）。同じ文書の中なので、門は足さない
    expect(types(editor)).toEqual(["mcpApp", "paragraph"]);
    expect(gatesOf(editor)).toEqual([""]);
  });

  it("どのドラッグも続いていないときにエディタに残っていた控えは、使わない", async () => {
    const editor = await mount();
    passDragged(editor);
    await drop(editor, { "text/html": "<p>外の文</p>", "text/plain": "外の文" });
    expect(dynamicOf(editor)).toEqual([]);
    expect(JSON.stringify(editor.document)).toContain("外の文");
  });
});

describe("ドラッグの印", () => {
  it("本文の外のつまみ（⠿）からのブロックのドラッグには、ブロックの形に結びついた own の印が添う", async () => {
    const editor = await mount();
    const blocks = inBlock("<p>x</p>");
    const data = store({ "blocknote/html": blocks });
    await dragStartFrom(handleOf(editor), data);
    expect(readTrustedDrag(data as any)).toEqual({ origin: "own", html: blocks });
    // ブロックの形に付いた印なので、文字を選んだドラッグ用の写しは足さない
    expect(data.data[CLIP_BODY_MIME]).toBeUndefined();
  });

  it("文字を選んで掴んだドラッグには、text/html の写しに結びついた印が添う", async () => {
    document.elementFromPoint ??= () => null;
    const editor = await mount();
    editor.prosemirrorView.posAtCoords = () => null;
    act(() => {
      editor._tiptapEditor.commands.selectAll();
    });
    const data = store();
    await act(async () => {
      const event = new MouseEvent("dragstart", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
      Object.defineProperty(event, "dataTransfer", { value: data });
      editor.prosemirrorView.dom.dispatchEvent(event);
    });
    expect(data.data["text/html"]).toContain("本文");
    expect(data.data["blocknote/html"]).toBeUndefined();
    expect(data.data[CLIP_BODY_MIME]).toBe(data.data["text/html"]);
    expect(readTrustedDrag(data as any)).toEqual({ origin: "own", html: data.data["text/html"] });
    editor.prosemirrorView.dragging = null;
  });

  it("読み取り専用の画面から文字を掴んだドラッグは写しにする（元の選択を消すための控えを残さない）", async () => {
    document.elementFromPoint ??= () => null;
    for (const [editable, kept] of [
      [false, false],
      [true, true],
    ] as const) {
      const editor = await mount(true, [block], editable);
      const view = editor.prosemirrorView;
      view.posAtCoords = () => null;
      act(() => {
        editor._tiptapEditor.commands.selectAll();
      });
      const data = store();
      await act(async () => {
        const event = new MouseEvent("dragstart", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
        Object.defineProperty(event, "dataTransfer", { value: data });
        view.dom.dispatchEvent(event);
      });
      // 中身と印は、編集できる画面と同じように置く
      expect(data.data["text/html"], String(editable)).toContain("本文");
      expect(readTrustedDrag(data as any)?.origin, String(editable)).toBe("own");
      // BlockNote は、ドラッグ元のエディタに控えが残っていると、別のエディタへ落とした後に元の選択を消す
      expect(!!view.dragging, String(editable)).toBe(kept);
      view.dragging = null;
      cleanup();
    }
  });

  // つまみの持ち主が分からないとき（エディタの持ち物として登録されていない要素から始まったとき）の決め方
  describe("持ち主の分からないつまみ", () => {
    const selectAll = (editor: any) =>
      act(() => {
        editor._tiptapEditor.commands.selectAll();
      });

    it("その中身を選んでいるエディタが自分のノートなら own になる", async () => {
      const mine = await mount();
      await mount(false, [{ ...block, id: "b", content: [{ type: "text", text: "他人の文", styles: {} }] }]);
      selectAll(mine);
      const blocks = selectionHtml(mine);
      const data = store({ "blocknote/html": blocks });
      await dragStartFrom(handleOf(null), data);
      expect(readTrustedDrag(data as any)).toEqual({ origin: "own", html: blocks });
    });

    it("その中身を選んでいるエディタが他人の中身を描く画面なら、自分のノートのエディタが並んでいても shared になる", async () => {
      await mount();
      const other = await mount(false, [{ ...block, id: "b", content: [{ type: "text", text: "他人の文", styles: {} }] }]);
      selectAll(other);
      const blocks = selectionHtml(other);
      expect(blocks).toContain("他人の文");
      const data = store({ "blocknote/html": blocks });
      await dragStartFrom(handleOf(null), data);
      expect(readTrustedDrag(data as any)).toEqual({ origin: "shared", html: blocks });
    });

    it.each([
      ["自分のノートの画面を先に立てたとき", [true, false]],
      ["他人の中身を描く画面を先に立てたとき", [false, true]],
    ] as [string, boolean[]][])("自分のノートと他人の画面の両方が同じ中身を選んでいたら、shared が勝つ（%s）", async (_name, order) => {
      const editors = [];
      for (const autoLoad of order) editors.push(await mount(autoLoad));
      for (const editor of editors) selectAll(editor);
      const blocks = selectionHtml(editors[0]);
      expect(selectionHtml(editors[1])).toBe(blocks);
      const data = store({ "blocknote/html": blocks });
      await dragStartFrom(handleOf(null), data);
      expect(readTrustedDrag(data as any)).toEqual({ origin: "shared", html: blocks });
    });

    it("どのエディタの選択とも違う中身には、印を付けない", async () => {
      const mine = await mount();
      await mount(false);
      selectAll(mine);
      const data = store({ "blocknote/html": inBlock("<p>だれも選んでいない文</p>") });
      await dragStartFrom(handleOf(null), data);
      expect(readTrustedDrag(data as any)).toBeNull();
      expect(data.data[CLIP_MARK_MIME]).toBeUndefined();
    });
  });
});
