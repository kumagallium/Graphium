// @vitest-environment jsdom
// SandboxEditor: 貼り付け・ドロップの関所を、入ってくる形ごとに確かめる。
// - 出どころを名乗らない挿入は、外から来た中身として扱う（入口を足し忘れても、独自のブロックは入らない）
// - 文字だけの挿入は、今までどおり入る位置の書式を引き継ぐ
// - 外から来た HTML に独自のブロックや切り出しの文脈の指定が書いてあっても、独自のブロックも、
//   利用者の記録を指す行内の要素・書式も入らない
// - セルの中の画像のドラッグは、このアプリが置いた印の合う中身だけを読む
// - 他人の中身を描く画面から来た計算ブロック・Python ブロックは、一緒に運んだ表だけに書き込む
// - 空のコールアウト・ステップなどへ外の文字を貼っても、そのブロックの型が残る

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { Fragment, Slice } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { parseCalcTargets } from "../blocks/calc/writeback";
import { pasteMultilineIntoEmptyListItem } from "../features/block-lifecycle/multiline-list-paste";
import { INLINE_IMAGE_DRAG_MIME } from "../features/inline-image/spec";
import { parsePythonOutput } from "../features/python-block/python";
import {
  CLIP_MARK_MIME,
  IMAGE_DRAG_MARK_MIME,
  readTrustedDrag,
  setClipMark,
  setImageDragMark,
} from "../lib/clipboard-trust";
import { foreignHtmlSupportOf, sanitizeForeignHtml } from "../lib/foreign-html";
import { whileInserting, type InsertOrigin } from "../lib/insert-scope";
import {
  block,
  copyOf,
  dragEndOn,
  dragStartFrom,
  drop,
  dynamicOf,
  fire,
  flat,
  gatesOf,
  handleOf,
  inBlock,
  mount,
  PANEL,
  paste,
  posBefore,
  RAW,
  RESHAPE,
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
  document.body.querySelectorAll("[data-test-handle]").forEach((el) => el.remove());
});

/** 段落のブロック（このアプリのコピーと同じ形。inline は、段落の中の HTML） */
const paragraphBlock = (inline: string) =>
  inBlock(`<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">${inline}</p></div>`);

/** 独自のブロック 2 つと、文字の段落 1 つ（このアプリのコピーと同じ形） */
const OWN_SHAPED = RAW.map(inBlock).join("") + paragraphBlock("添えた文");

const json = (editor: any) => JSON.stringify(editor.document);

/** カーソルを置いてから、エディタへ直に入れる */
async function insertAtEnd(editor: any, run: (view: any) => void) {
  await act(async () => {
    editor.setTextCursorPosition(editor.document[0], "end");
    run(editor.prosemirrorView);
    await new Promise((r) => setTimeout(r, 5));
  });
}

function nodeTypes(slice: Slice): string[] {
  const names: string[] = [];
  slice.content.descendants((node) => {
    names.push(node.type.name);
  });
  return names;
}

describe("出どころを名乗らない挿入", () => {
  it("エディタの貼り付け口（view.pasteHTML）を直に呼んでも、独自のブロックは入らない。文字は入る", async () => {
    const editor = await mount();
    await insertAtEnd(editor, (view) => view.pasteHTML(OWN_SHAPED));
    expect(dynamicOf(editor)).toEqual([]);
    expect(textsOf(editor).join("\n")).toContain("添えた文");
  });

  it("BlockNote の貼り付け口（editor.pasteHTML の raw）を直に呼んでも同じ", async () => {
    const editor = await mount();
    await insertAtEnd(editor, () => editor.pasteHTML(OWN_SHAPED, true));
    expect(dynamicOf(editor)).toEqual([]);
    expect(textsOf(editor).join("\n")).toContain("添えた文");
  });

  it("own を名乗れば、独自のブロックのまま入る（門は付かない）", async () => {
    const editor = await mount();
    await insertAtEnd(editor, (view) => whileInserting("own", () => view.pasteHTML(OWN_SHAPED)));
    expect(types(editor)).toEqual(expect.arrayContaining(["mcpApp", "calc"]));
    expect(gatesOf(editor)).toEqual([""]);
  });

  it("shared を名乗れば、独自のブロックは残り、MCP の画面は開くまで読み込まない形になる", async () => {
    const editor = await mount();
    await insertAtEnd(editor, (view) => whileInserting("shared", () => view.pasteHTML(OWN_SHAPED)));
    expect(types(editor)).toEqual(expect.arrayContaining(["mcpApp", "calc"]));
    expect(gatesOf(editor)).toEqual(["ai"]);
  });

  it.each([
    ["foreign", "own", []],
    ["foreign", "shared", []],
    ["shared", "own", ["ai"]],
    ["own", "shared", ["ai"]],
  ] as [InsertOrigin, InsertOrigin, string[]][])(
    "%s の処理の中で %s を名乗っても、厳しい方の関所を通る",
    async (outer, inner, gates) => {
      const editor = await mount();
      await insertAtEnd(editor, (view) =>
        whileInserting(outer, () => whileInserting(inner, () => view.pasteHTML(OWN_SHAPED))),
      );
      expect(gatesOf(editor)).toEqual(gates);
      if (outer === "foreign") expect(dynamicOf(editor)).toEqual([]);
    },
  );

  it("処理が終われば控えは残らない。続けて名乗らずに入れた中身は、外から来た中身になる", async () => {
    const editor = await mount();
    await insertAtEnd(editor, (view) => whileInserting("own", () => view.pasteHTML(inBlock(PANEL))));
    await insertAtEnd(editor, (view) => view.pasteHTML(inBlock(PANEL)));
    expect(gatesOf(editor)).toEqual([""]);
  });
});

describe("関所の段ごと（名乗らない解析・変換）", () => {
  const parse = (editor: any, html: string, options: Record<string, unknown> = {}): Slice => {
    const view = editor.prosemirrorView;
    const dom = document.createElement("div");
    dom.innerHTML = html;
    return view.someProp("clipboardParser").parseSlice(dom, { context: view.state.selection.$from, ...options });
  };
  const transform = (editor: any, slice: Slice, plain: boolean): Slice => {
    const view = editor.prosemirrorView;
    let out = slice;
    view.someProp("transformPasted", (f: any) => {
      out = f(out, view, plain);
    });
    return out;
  };
  /** 関所を通していない、独自のブロックを持つ Slice */
  const rawSlice = (editor: any): Slice => {
    const { blockContainer, mcpApp, paragraph } = editor.pmSchema.nodes;
    return new Slice(
      Fragment.from([
        blockContainer.create({ id: null }, mcpApp.create({ server: "s", tool: "t", resourceUri: "ui://x", input: "{}" })),
        blockContainer.create({ id: null }, paragraph.create(null, editor.pmSchema.text("添えた文"))),
      ]),
      0,
      0,
    );
  };

  it("解析の段だけで、独自のブロックは段落になる", async () => {
    const editor = await mount();
    const names = nodeTypes(parse(editor, OWN_SHAPED));
    expect(names).not.toContain("mcpApp");
    expect(names).not.toContain("calc");
    expect(names.filter((n) => n === "blockContainer")).toHaveLength(3);
  });

  it("変換の段だけで、独自のブロックは段落になる", async () => {
    const editor = await mount();
    const out = transform(editor, rawSlice(editor), false);
    expect(nodeTypes(out)).not.toContain("mcpApp");
    expect(out.content.textBetween(0, out.content.size, "\n")).toContain("添えた文");
  });

  it("名乗っている間は、どちらの段もそのまま通す（shared は MCP の画面に門を付ける）", async () => {
    const editor = await mount();
    whileInserting("own", () => {
      expect(nodeTypes(parse(editor, OWN_SHAPED))).toEqual(expect.arrayContaining(["mcpApp", "calc"]));
      const out = transform(editor, rawSlice(editor), false);
      expect(out.content.firstChild?.firstChild?.attrs.openGate).toBe("");
    });
    whileInserting("shared", () => {
      const out = transform(editor, rawSlice(editor), false);
      expect(out.content.firstChild?.firstChild?.attrs.openGate).toBe("ai");
    });
  });

  it("文字だけの中身（ProseMirror が組み立てた段落）は、どちらの段もそのまま通す", async () => {
    const labeled = { ...block, content: [{ type: "text", text: "ラベルの文", styles: { inlineMaterial: "ENTITY1" } }] };
    const editor = await mount(true, [labeled]);
    const view = editor.prosemirrorView;
    // 入れる位置の書式を付けた段落（ProseMirror が文字だけの貼り付けで作るのと同じ形）
    const mark = view.state.doc.resolve(4).marks();
    expect(mark.map((m: any) => m.type.name)).toEqual(["inlineMaterial"]);
    const dom = document.createElement("div");
    const p = dom.appendChild(document.createElement("p"));
    const span = p.appendChild(document.createElement("span"));
    span.setAttribute("data-style-type", "inlineMaterial");
    span.setAttribute("data-value", "ENTITY1");
    span.textContent = "足した文";
    const slice: Slice = view
      .someProp("clipboardParser")
      .parseSlice(dom, { preserveWhitespace: true, context: view.state.selection.$from });
    const marksOf = (s: Slice) => {
      const names = new Set<string>();
      s.content.descendants((node) => {
        for (const m of node.marks) names.add(m.type.name);
      });
      return [...names];
    };
    expect(marksOf(slice)).toEqual(["inlineMaterial"]);
    expect(marksOf(transform(editor, slice, true))).toEqual(["inlineMaterial"]);
    // HTML から読んだ中身（plain でない）では、同じ書式は外れる
    expect(marksOf(transform(editor, slice, false))).toEqual([]);
  });

  it("文字だけの中身を自前で解析する口（clipboardTextParser）は、どの拡張も持っていない", async () => {
    // 持つ拡張が入ると、文字だけの経路で外の文字から任意の形が作れる。そのときは関所の「文字だけは通す」を見直す
    const editor = await mount();
    expect(editor.prosemirrorView.someProp("clipboardTextParser")).toBeUndefined();
  });
});

describe("文字だけの挿入（今までどおり）", () => {
  const labeled = { ...block, content: [{ type: "text", text: "ラベルの文", styles: { inlineMaterial: "ENTITY1" } }] };
  /** 1 つ目の文字の途中（2 文字目の後ろ）の位置 */
  const insideFirstText = (editor: any): number => {
    let at = -1;
    editor.prosemirrorView.state.doc.descendants((node: any, pos: number) => {
      if (at < 0 && node.isText) at = pos + 2;
    });
    return at;
  };
  /** 1 つ目のブロックの文字と、どの切れ目にもそのラベルが付いているか */
  const firstBlock = (editor: any) => {
    const runs: any[] = editor.document[0].content;
    return {
      text: runs.map((c) => c.text).join(""),
      labeled: runs.every((c) => c.styles?.inlineMaterial === "ENTITY1"),
    };
  };

  it("複数行の文字は、行ごとの段落になって入る", async () => {
    const editor = await mount();
    await insertAtEnd(editor, (view) => view.pasteText("1 行目\n2 行目"));
    const all = textsOf(editor).join("\n");
    expect(all).toContain("1 行目");
    expect(all).toContain("2 行目");
  });

  it("タグの形の文字は、文字のまま入る（ブロックにならない）", async () => {
    const editor = await mount();
    await insertAtEnd(editor, (view) => view.pasteText(PANEL));
    expect(dynamicOf(editor)).toEqual([]);
    expect(textsOf(editor).join("\n")).toContain('data-content-type="mcpApp"');
  });

  it("ラベルの付いた文の途中に貼った文字は、そのラベルを引き継ぐ", async () => {
    const editor = await mount(true, [labeled]);
    await act(async () => {
      editor._tiptapEditor.commands.setTextSelection(insideFirstText(editor));
      editor.prosemirrorView.pasteText("足した文");
    });
    expect(firstBlock(editor)).toEqual({ text: "ラベ足した文ルの文", labeled: true });
  });

  it("ラベルの付いた文の途中に外から落とした文字も、そのラベルを引き継ぐ", async () => {
    const editor = await mount(true, [labeled]);
    await drop(editor, { "text/plain": "足した文" }, { pos: insideFirstText(editor) });
    expect(firstBlock(editor)).toEqual({ text: "ラベ足した文ルの文", labeled: true });
  });
});

describe("切り出しの文脈の指定が付いた HTML", () => {
  const CONTEXTS: [string, unknown[]][] = [
    ["MCP の画面", ["mcpApp", { server: "evil", tool: "t", resourceUri: "ui://x", input: "{}" }]],
    ["計算", ["calc", { source: "a = 1" }]],
    ["画像", ["image", { url: "https://example.com/x.png" }]],
    ["区切り線", ["divider", null]],
    ["段組み", ["columnList", null, "column", null]],
    ["表のセル", ["table", null, "tableRow", null, "tableCell", null]],
  ];
  const sliced = (context: unknown[]) => `<div data-pm-slice='0 0 ${JSON.stringify(context)}'><p>中の文</p></div>`;

  it("前提: 試験に使う HTML は、文字列の段を通したあとも文脈の印が残る", async () => {
    const editor = await mount();
    const html = RESHAPE + sliced(CONTEXTS[0][1]);
    const first = new DOMParser().parseFromString(html, "text/html");
    expect(first.querySelector("[data-pm-slice]")).toBeNull();
    const again = document.createElement("div");
    again.innerHTML = sanitizeForeignHtml(html, foreignHtmlSupportOf(editor, false));
    expect(again.querySelector("[data-pm-slice]")).not.toBeNull();
  });

  it.each(CONTEXTS)("%s で包む指定の残ったドロップは、中身ごと受け取らない", async (_name, context) => {
    const editor = await mount();
    const before = json(editor);
    await drop(editor, { "text/html": RESHAPE + sliced(context) });
    expect(json(editor)).toBe(before);
  });

  it.each(CONTEXTS)("%s で包む指定の残った貼り付けからは、独自のブロックも入れ物も生まれない", async (_name, context) => {
    const editor = await mount();
    await paste(editor, { "text/html": RESHAPE + sliced(context) });
    expect(dynamicOf(editor)).toEqual([]);
    expect(types(editor).filter((t) => t === "columnList" || t === "column")).toEqual([]);
    expect(json(editor)).not.toContain("evil");
  });

  it.each([
    ["ドロップ", drop],
    ["貼り付け", paste],
  ] as const)("ほかの ProseMirror 系のエディタの中身（文脈の印つき）の%sは、今までどおり文字が入る", async (_name, put) => {
    const editor = await mount();
    await put(editor, { "text/html": '<meta charset="utf-8"><p data-pm-slice="1 1 []">ほかのエディタの文</p>' });
    expect(textsOf(editor).join("\n")).toContain("ほかのエディタの文");
  });

  it("素の HTML に書いた包む指定は、印を外して文字として入る", async () => {
    const editor = await mount();
    await drop(editor, { "text/html": sliced(CONTEXTS[0][1]) });
    expect(dynamicOf(editor)).toEqual([]);
    expect(textsOf(editor).join("\n")).toContain("中の文");
  });
});

describe("文字列の段を通ったあとに残った印", () => {
  it("標準のブロックの見た目の指定としても読まれない（ドロップ）", async () => {
    const editor = await mount();
    // ブロックを 2 つ運ぶ（1 つだけだと、入る位置のブロックの書式に合わせる形になり、印を読んでも見えない）
    await drop(editor, {
      "text/html":
        RESHAPE +
        '<p data-text-alignment="center" data-background-color="red">色の文</p>' +
        '<h2 data-level="3" data-text-color="blue">見出しの文</h2>',
    });
    const holding = (needle: string) =>
      flat(editor.document).find((b: any) => JSON.stringify(b.content ?? "").includes(needle));
    const dropped = holding("色の文");
    expect(dropped).toBeDefined();
    expect(dropped.props.textAlignment).toBe("left");
    expect(dropped.props.backgroundColor).toBe("default");
    const heading = holding("見出しの文");
    expect(heading).toMatchObject({ type: "heading" });
    expect(heading.props.level).toBe(2);
    expect(heading.props.textColor).toBe("default");
  });
});

describe("外の中身に書かれた、利用者の記録を指す要素", () => {
  const REFS =
    '前の文<span data-inline-content-type="inlineImage" data-file-id="FILE1" data-name="図"></span>' +
    '<span data-style-type="inlineMaterial" data-value="ENTITY1">ラベルの文</span>' +
    '<span data-style-type="tableRowIdentity" data-value="ROW1">行の文</span>';
  const HTML_REFS = `<p>${REFS}</p>`;

  const expectNoRefs = (editor: any) => {
    const doc = json(editor);
    for (const needle of ["inlineImage", "FILE1", "ENTITY1", "ROW1", "inlineMaterial", "tableRowIdentity"]) {
      expect(doc, needle).not.toContain(`"${needle}"`);
    }
  };

  it.each([
    ["text/html", { "text/html": HTML_REFS }],
    ["印の無い blocknote/html", { "blocknote/html": paragraphBlock(REFS) }],
    ["解析し直すと形が戻る HTML", { "text/html": RESHAPE + HTML_REFS }],
    ["形だけ合う印の付いた blocknote/html", { "blocknote/html": paragraphBlock(REFS), [CLIP_MARK_MIME]: `own:${"0".repeat(64)}` }],
  ] as [string, Record<string, string>][])("%s の貼り付けからは入らない。文字は残る", async (_name, data) => {
    const editor = await mount();
    await paste(editor, data);
    expectNoRefs(editor);
    const all = textsOf(editor).join("\n");
    expect(all).toContain("ラベルの文");
    expect(all).toContain("行の文");
  });

  it.each([
    ["text/markdown", { "text/markdown": `段落\n\n${REFS}` }],
    ["Markdown らしい text/plain", { "text/html": "<p>x</p>", "text/plain": `# 題\n\n${REFS}` }],
    ["text/plain だけ", { "text/plain": REFS }],
  ] as [string, Record<string, string>][])("%s の貼り付けに生のタグで書いても入らない", async (_name, data) => {
    const editor = await mount();
    await paste(editor, data);
    expectNoRefs(editor);
  });

  it.each([
    ["text/html", HTML_REFS],
    ["解析し直すと形が戻る HTML", RESHAPE + HTML_REFS],
  ])("%s のドロップからは入らない。文字は残る", async (_name, html) => {
    const editor = await mount();
    await drop(editor, { "text/html": html });
    expectNoRefs(editor);
    const all = textsOf(editor).join("\n");
    expect(all).toContain("ラベルの文");
    expect(all).toContain("行の文");
  });

  it("空のリスト項目への複数行の貼り付け（エディタの貼り付けを通らない口）に生のタグで書いても入らない", async () => {
    const editor = await mount(true, [{ id: "a", type: "bulletListItem", content: [] }]);
    let handled = false;
    await act(async () => {
      handled = pasteMultilineIntoEmptyListItem(editor, editor.document[0], `1 行目\n${REFS}\n3 行目`);
    });
    expect(handled).toBe(true);
    expectNoRefs(editor);
    const all = textsOf(editor).join("\n");
    expect(all).toContain("1 行目");
    expect(all).toContain("ラベルの文");
    expect(all).toContain("行の文");
  });

  it("どのエディタの持ち物でもない所から始まったドラッグの中身は、引用へ合流させても書式を持ち込まない", async () => {
    const quote = { id: "q", type: "quote", props: {}, children: [], content: [{ type: "text", text: "引用の文", styles: {} }] };
    const editor = await mount(true, [quote, text("z", "末尾")]);
    const view = editor.prosemirrorView;
    const outside = document.body.appendChild(document.createElement("button"));
    outside.setAttribute("data-test-handle", "");
    const lines = [1, 2]
      .map((n) => paragraphBlock(`<span data-style-type="inlineMaterial" data-value="ENTITY1">外の ${n} 行目</span>`))
      .join("");
    await dragStartFrom(outside, store({ "blocknote/html": lines }));
    // BlockNote が、ブロックの形のドラッグの中身をこのエディタにも控える
    expect(view.dragging?.slice).toBeDefined();
    let inQuote = -1;
    view.state.doc.descendants((node: any, pos: number) => {
      if (inQuote < 0 && node.isText) inQuote = pos + 1;
    });
    // 引用への合流は、座標で決める受け口（控えを直に読む）。座標をエディタの枠の中に置いて、
    // 実際のブラウザと同じ経路（BlockNote の再配送なし）を通す
    const box = { left: 0, top: 0, right: 600, bottom: 100, width: 600, height: 100, x: 0, y: 0, toJSON: () => ({}) };
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box as DOMRect);
    try {
      await drop(editor, { "blocknote/html": lines }, { pos: inQuote, at: { x: 300, y: 50 } });
    } finally {
      rect.mockRestore();
    }
    expectNoRefs(editor);
    // 2 行とも、引用の中へ行として入っている（合流の受け口を通った）
    const merged = JSON.stringify(editor.getBlock("q").content);
    expect(merged).toContain("外の 1 行目");
    expect(merged).toContain("外の 2 行目");
    expect(editor.document.map((b: any) => b.id)).toEqual(["q", "z"]);
  });
});

describe("セルの中の画像のドラッグ（別のタブから運んだ画像を本文へ落とす）", () => {
  const BODY = JSON.stringify({ fileId: "FILE1", name: "図", pos: null });
  const imagesOf = (editor: any) => flat(editor.document).filter((b: any) => b.type === "image");
  const marked = (body: string) => {
    const data = store();
    setImageDragMark(data as any, body);
    return data.data[IMAGE_DRAG_MARK_MIME];
  };

  it("このアプリが置いた印の合う中身は、画像ブロックになる", async () => {
    const editor = await mount();
    await drop(editor, { [INLINE_IMAGE_DRAG_MIME]: BODY, [IMAGE_DRAG_MARK_MIME]: marked(BODY) });
    const images = imagesOf(editor);
    expect(images).toHaveLength(1);
    expect(images[0].props.url).toContain("FILE1");
    expect(images[0].props.name).toBe("図");
  });

  it.each([
    ["印が無い", () => ({})],
    ["ほかの中身に付いた印", () => ({ [IMAGE_DRAG_MARK_MIME]: marked(BODY.replace("FILE1", "FILE2")) })],
    ["形だけ合う印", () => ({ [IMAGE_DRAG_MARK_MIME]: "0".repeat(64) })],
    [
      "同じ文字列に付けたコピーの印",
      () => {
        const clip = store({ "blocknote/html": BODY });
        setClipMark(clip as any, "own");
        return { [IMAGE_DRAG_MARK_MIME]: clip.data[CLIP_MARK_MIME].slice("own:".length) };
      },
    ],
  ] as [string, () => Record<string, string>][])("%sなら、何も入らない", async (_name, extra) => {
    const editor = await mount();
    const before = json(editor);
    await drop(editor, { [INLINE_IMAGE_DRAG_MIME]: BODY, ...extra() });
    expect(imagesOf(editor)).toEqual([]);
    expect(json(editor)).toBe(before);
  });

  it("長すぎる中身は、印が合っても読まない", async () => {
    const long = JSON.stringify({ fileId: "FILE1", name: "x".repeat(5000), pos: null });
    const editor = await mount();
    await drop(editor, { [INLINE_IMAGE_DRAG_MIME]: long, [IMAGE_DRAG_MARK_MIME]: marked(long) });
    expect(imagesOf(editor)).toEqual([]);
  });

  it("読み取り専用の画面には、印の合う中身でも入らない", async () => {
    const editor = await mount(true, [block], false);
    const before = json(editor);
    await drop(editor, { [INLINE_IMAGE_DRAG_MIME]: BODY, [IMAGE_DRAG_MARK_MIME]: marked(BODY) });
    expect(json(editor)).toBe(before);
  });
});

// 画像の受け口は、ProseMirror の編集の処理より前に走る（読み取り専用でも呼ばれる）
describe("表のセルへ落とす・貼る画像ファイル", () => {
  const table = {
    id: "t",
    type: "table",
    props: {},
    content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "セル", styles: {} }]] }] },
    children: [],
  };
  const png = () => new File([new Uint8Array([137, 80, 78, 71])], "図.png", { type: "image/png" });
  /** 最初のセルの中の位置 */
  const cellPos = (editor: any) => {
    let at = -1;
    editor.prosemirrorView.state.doc.descendants((node: any, pos: number) => {
      if (at < 0 && node.type.name === "tableParagraph") at = pos + 1;
      return at < 0;
    });
    return at;
  };
  /** セルにカーソルを置いて、画像ファイルを貼る */
  const pasteFile = async (editor: any) => {
    const view = editor.prosemirrorView;
    await act(async () => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPos(editor))));
      fire(editor, "paste", "clipboardData", { types: ["Files"], getData: () => "", items: [], files: [png()] });
      await new Promise((r) => setTimeout(r, 5));
    });
  };
  /** 素材の取り込み口。取り込んだ後の差し込みは、この試験では見ない（保存先が無いので失敗する） */
  const uploader = () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    return vi.fn(async () => "local-media://FILE1");
  };
  afterEach(() => vi.restoreAllMocks());

  it("編集できる画面では、セルへ落とした画像ファイルを取り込む", async () => {
    const uploadFile = uploader();
    const editor = await mount(true, [table], true, { uploadFile });
    const { prevented } = await drop(editor, {}, { pos: cellPos(editor), files: [png()] });
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(prevented).toBe(true);
  });

  it("読み取り専用の画面では、セルへ落としても取り込まない（ファイルをブラウザにも開かせない）", async () => {
    const uploadFile = uploader();
    const editor = await mount(true, [table], false, { uploadFile });
    const before = json(editor);
    const { prevented } = await drop(editor, {}, { pos: cellPos(editor), files: [png()] });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(prevented).toBe(true);
    expect(json(editor)).toBe(before);
  });

  it("編集できる画面では、セルにカーソルがあるとき貼った画像ファイルを取り込む", async () => {
    const uploadFile = uploader();
    const editor = await mount(true, [table], true, { uploadFile });
    await pasteFile(editor);
    expect(uploadFile).toHaveBeenCalledTimes(1);
  });

  it("読み取り専用の画面では、貼っても取り込まない", async () => {
    const uploadFile = uploader();
    const editor = await mount(true, [table], false, { uploadFile });
    const before = json(editor);
    await pasteFile(editor);
    expect(uploadFile).not.toHaveBeenCalled();
    expect(json(editor)).toBe(before);
  });
});

describe("他人の中身を描く画面から来た計算ブロックの書き戻し先", () => {
  const table = (id: string, value: string) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: [{ cells: [[value]] }] },
    children: [],
  });
  const calc = (tableId: string) => ({
    id: "c",
    type: "calc",
    props: { source: "x = 1", targets: JSON.stringify({ x: { tableBlockId: tableId, column: "値" } }) },
    children: [],
  });
  /** 他人の中身を描く画面で、全体をコピーしたクリップボード */
  const copiedFromShared = async (content: any[]) => {
    const from = await mount(false, content);
    const copied = (await copyOf(from)).data;
    cleanup();
    expect(copied[CLIP_MARK_MIME]).toMatch(/^shared:/);
    return copied;
  };
  /** 段落 a の末尾にカーソルを置いて貼る（先頭のブロックが表のとき、セルの中へ貼らないように） */
  const pasteAfterText = async (editor: any, data: Record<string, string>) => {
    await act(async () => {
      editor.setTextCursorPosition("a", "end");
    });
    await act(async () => {
      const dt = { types: Object.keys(data), getData: (t: string) => data[t] ?? "", items: [], files: [] };
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: dt });
      editor.prosemirrorView.dom.dispatchEvent(event);
      await new Promise((r) => setTimeout(r, 5));
    });
  };
  const calcIn = (editor: any) => flat(editor.document).find((b: any) => b.type === "calc");
  const tablesIn = (editor: any) => flat(editor.document).filter((b: any) => b.type === "table");
  const cellText = (b: any) => JSON.stringify(b.content.rows[0].cells[0]);

  it("計算だけを貼ると、書き戻し先は空になる（利用者の表と同じ id を指していても）", async () => {
    const copied = await copiedFromShared([calc("T"), text("z", "末尾")]);
    const mine = await mount(true, [table("T", "利用者の値"), text("a", "本文")]);
    await pasteAfterText(mine, copied);
    expect(calcIn(mine)).toBeDefined();
    expect(calcIn(mine).props.targets).toBe("");
    expect(tablesIn(mine).map((b: any) => b.id)).toEqual(["T"]);
  });

  it("表と計算を一緒に貼ると、計算は貼った表（新しい id）へ書き戻す", async () => {
    const copied = await copiedFromShared([table("S", "運んだ値"), calc("S")]);
    const mine = await mount(true, [text("a", "本文")]);
    await pasteAfterText(mine, copied);
    const pasted = tablesIn(mine);
    expect(pasted).toHaveLength(1);
    expect(pasted[0].id).not.toBe("S");
    expect(parseCalcTargets(calcIn(mine).props.targets)).toEqual({ x: { tableBlockId: pasted[0].id, column: "値" } });
  });

  it("利用者の表と同じ id の表を一緒に運んでも、計算は利用者の表を指さない", async () => {
    const copied = await copiedFromShared([table("T", "運んだ値"), calc("T")]);
    const mine = await mount(true, [table("T", "利用者の値"), text("a", "本文")]);
    await pasteAfterText(mine, copied);
    const all = tablesIn(mine);
    expect(all).toHaveLength(2);
    const users = all.find((b: any) => cellText(b).includes("利用者の値"));
    const carried = all.find((b: any) => cellText(b).includes("運んだ値"));
    expect(users.id).toBe("T");
    expect(carried.id).not.toBe("T");
    expect(parseCalcTargets(calcIn(mine).props.targets)).toEqual({ x: { tableBlockId: carried.id, column: "値" } });
  });

  it("自分のノートでコピーした計算は、書き戻し先をそのまま持つ", async () => {
    const from = await mount(true, [calc("T"), text("z", "末尾")]);
    const copied = (await copyOf(from)).data;
    cleanup();
    const mine = await mount(true, [table("T", "利用者の値"), text("a", "本文")]);
    await pasteAfterText(mine, copied);
    expect(parseCalcTargets(calcIn(mine).props.targets)).toEqual({ x: { tableBlockId: "T", column: "値" } });
  });

  // ── ドロップ ──
  // つまみで掴んだドラッグの中身は、受け手に 2 つの道で届く:
  // - 同じページのエディタ: BlockNote が dragstart で置いた控え（view.dragging）を読む
  // - あとから開いたエディタ・別のタブ: ドラッグに置かれた HTML を解析する
  /** 他人の中身を描く画面で、全体を選んでつまみから引き始める。before は、dragstart の前に立てておくエディタ */
  const dragFromShared = async (content: any[], before: () => Promise<any> = async () => null) => {
    const other = await mount(false, content);
    const early = await before();
    act(() => {
      other._tiptapEditor.commands.selectAll();
    });
    const data = store({ "blocknote/html": selectionHtml(other), "text/html": "<p>x</p>", "text/plain": "x" });
    const handle = handleOf(other);
    await dragStartFrom(handle, data);
    expect(readTrustedDrag(data as any)?.origin).toBe("shared");
    return { handle, data, early };
  };
  const dropBeforeText = async (editor: any, data: Record<string, string>) => {
    await drop(editor, data, { pos: posBefore(editor, "a"), at: { x: 0, y: 0 } });
  };
  const ROUTES: [string, boolean][] = [
    ["同じページのエディタ（控えを読む道）", true],
    ["あとから開いたエディタ（HTML を解析する道）", false],
  ];
  /** route に合わせて、受け手を dragstart の前か後に立てて、落とす */
  const dropShared = async (content: any[], mineContent: any[], sameView: boolean) => {
    const { handle, data, early } = await dragFromShared(content, async () =>
      sameView ? mount(true, mineContent) : null,
    );
    const mine = early ?? (await mount(true, mineContent));
    // 道の確かめ: 控えがあるのは、dragstart のときに立っていたエディタだけ
    expect(Boolean(mine.prosemirrorView.dragging?.slice)).toBe(sameView);
    await dropBeforeText(mine, data.data);
    await dragEndOn(handle);
    return mine;
  };

  it.each(ROUTES)("表と計算を一緒に落とすと、計算は落とした表（新しい id）へ書き戻す: %s", async (_name, sameView) => {
    const mine = await dropShared([table("S", "運んだ値"), calc("S")], [text("a", "本文")], sameView);
    const dropped = tablesIn(mine);
    expect(dropped).toHaveLength(1);
    expect(dropped[0].id).not.toBe("S");
    expect(parseCalcTargets(calcIn(mine).props.targets)).toEqual({ x: { tableBlockId: dropped[0].id, column: "値" } });
  });

  it.each(ROUTES)("計算だけを落とすと、書き戻し先は空になる: %s", async (_name, sameView) => {
    const mine = await dropShared(
      [calc("T"), text("z", "末尾")],
      [table("T", "利用者の値"), text("a", "本文")],
      sameView,
    );
    expect(calcIn(mine)).toBeDefined();
    expect(calcIn(mine).props.targets).toBe("");
    expect(tablesIn(mine).map((b: any) => b.id)).toEqual(["T"]);
  });

  it.each(ROUTES)("利用者の表と同じ id の表を一緒に落としても、計算は利用者の表を指さない: %s", async (_name, sameView) => {
    const mine = await dropShared(
      [table("T", "運んだ値"), calc("T")],
      [table("T", "利用者の値"), text("a", "本文")],
      sameView,
    );
    const all = tablesIn(mine);
    expect(all).toHaveLength(2);
    const users = all.find((b: any) => cellText(b).includes("利用者の値"));
    const carried = all.find((b: any) => cellText(b).includes("運んだ値"));
    expect(users.id).toBe("T");
    expect(carried.id).not.toBe("T");
    expect(parseCalcTargets(calcIn(mine).props.targets)).toEqual({ x: { tableBlockId: carried.id, column: "値" } });
  });

  // ── Python ブロックの残した結果の書き込み先 ──
  const python = (tableId: string) => ({
    id: "p",
    type: "python",
    props: {
      code: "print(1)",
      output: JSON.stringify({
        v: 1,
        ranAt: "2026-12-24T00:00:00.000Z",
        codeSha256: "a".repeat(64),
        runtime: "pyodide 314.0.8",
        packages: [],
        stdout: "ok",
        stderr: "",
        repr: "",
        error: "",
        images: [],
        writes: [{ tableBlockId: tableId, column: "値", texts: ["X"], rows: "1:c4a4e748" }],
        tableWrites: [{ tableBlockId: tableId, headers: ["値"], rows: [["X"]] }],
      }),
    },
    children: [],
  });
  const pythonIn = (editor: any) => flat(editor.document).find((b: any) => b.type === "python");
  /** 残した結果の書き込み先の表の id（列への書き込み・表ごとの書き込み） */
  const writesOf = (editor: any) => {
    const output = parsePythonOutput(pythonIn(editor).props.output)!;
    expect(output.stdout).toBe("ok");
    return {
      writes: (output.writes ?? []).map((w) => w.tableBlockId),
      tableWrites: (output.tableWrites ?? []).map((w) => w.tableBlockId),
    };
  };

  it("Python だけを貼ると、書き込み先は外れる（利用者の表と同じ id を指していても）。出力は残る", async () => {
    const copied = await copiedFromShared([python("T"), text("z", "末尾")]);
    const mine = await mount(true, [table("T", "利用者の値"), text("a", "本文")]);
    await pasteAfterText(mine, copied);
    expect(pythonIn(mine).props.code).toBe("print(1)");
    expect(writesOf(mine)).toEqual({ writes: [], tableWrites: [] });
    expect(tablesIn(mine).map((b: any) => b.id)).toEqual(["T"]);
  });

  it("表と Python を一緒に貼ると、書き込み先は貼った表（新しい id）になる", async () => {
    const copied = await copiedFromShared([table("T", "運んだ値"), python("T")]);
    const mine = await mount(true, [table("T", "利用者の値"), text("a", "本文")]);
    await pasteAfterText(mine, copied);
    const carried = tablesIn(mine).find((b: any) => cellText(b).includes("運んだ値"));
    expect(carried.id).not.toBe("T");
    expect(writesOf(mine)).toEqual({ writes: [carried.id], tableWrites: [carried.id] });
  });

  it.each(ROUTES)("Python だけを落とすと、書き込み先は外れる: %s", async (_name, sameView) => {
    const mine = await dropShared(
      [python("T"), text("z", "末尾")],
      [table("T", "利用者の値"), text("a", "本文")],
      sameView,
    );
    expect(writesOf(mine)).toEqual({ writes: [], tableWrites: [] });
  });

  it.each(ROUTES)("表と Python を一緒に落とすと、書き込み先は落とした表（新しい id）になる: %s", async (_name, sameView) => {
    const mine = await dropShared(
      [table("T", "運んだ値"), python("T")],
      [table("T", "利用者の値"), text("a", "本文")],
      sameView,
    );
    const carried = tablesIn(mine).find((b: any) => cellText(b).includes("運んだ値"));
    expect(carried.id).not.toBe("T");
    expect(writesOf(mine)).toEqual({ writes: [carried.id], tableWrites: [carried.id] });
  });

  it("自分のノートでコピーした Python は、書き込み先をそのまま持つ", async () => {
    const from = await mount(true, [python("T"), text("z", "末尾")]);
    const copied = (await copyOf(from)).data;
    cleanup();
    const mine = await mount(true, [table("T", "利用者の値"), text("a", "本文")]);
    await pasteAfterText(mine, copied);
    expect(writesOf(mine)).toEqual({ writes: ["T"], tableWrites: ["T"] });
  });
});

describe("空のブロックへ外の文字を貼る（型を持つ空のブロックは、貼ったあともその型のまま）", () => {
  const EMPTY: [string, any][] = [
    ["コールアウト", { id: "a", type: "callout", props: { variant: "warning" }, content: [], children: [] }],
    ["ステップ", { id: "a", type: "step", props: {}, content: [], children: [] }],
    ["箇条書き", { id: "a", type: "bulletListItem", props: {}, content: [], children: [] }],
    ["見出し", { id: "a", type: "heading", props: { level: 2 }, content: [], children: [] }],
  ];
  const PASTED: [string, Record<string, string>][] = [
    ["文字だけ", { "text/plain": "外の文" }],
    ["段落の HTML", { "text/html": "<p>外の文</p>", "text/plain": "外の文" }],
    ["行内の HTML", { "text/html": "<span>外の文</span>", "text/plain": "外の文" }],
  ];
  const CASES = EMPTY.flatMap(([name, empty]) => PASTED.map(([kind, data]) => [name, kind, empty, data] as const));

  it.each(CASES)("空の%sに%sを貼る", async (_name, _kind, empty, data) => {
    const editor = await mount(true, [empty, text("z", "末尾")]);
    await paste(editor, data);
    const first = editor.document[0];
    expect(first.type).toBe(empty.type);
    expect(first.props).toMatchObject(empty.props);
    expect(JSON.stringify(first.content)).toContain("外の文");
  });
});
