// SandboxEditor の貼り付け・ドラッグの試験で使う部品（jsdom）。
// react-pdf と pdfjs-config の差し替え（vi.mock）は、使う試験ファイルの側に書く。

import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { NodeSelection } from "prosemirror-state";
import { LocaleProvider } from "../../i18n";
import { AiAssistantProvider } from "../ai-assistant/store";
import { LabelStoreProvider } from "../context-label/store";
import { LinkStoreProvider } from "../block-link/store";
import { McpAppAutoLoadContext } from "../../blocks/mcp-app/auto-load";
import { customBlockEntries } from "../../blocks/registry";
import { setClipMark, setDragMark, type ClipOrigin } from "../../lib/clipboard-trust";
import { SandboxEditor } from "../../base/editor";

/** jsdom に無いものを足す（beforeAll で呼ぶ） */
export function setupClipDom() {
  // jsdom に ClipboardEvent が無い（prosemirror の pasteHTML が作る）
  (globalThis as any).ClipboardEvent ??= class extends Event {
    clipboardData = null;
  };
  // jsdom の Range は位置を測れない（ドロップの後、エディタが選択の位置まで画面を送ろうとして測る）
  const range = Range.prototype as any;
  range.getClientRects ??= () => [];
  range.getBoundingClientRect ??= () => new DOMRect();
  document.elementFromPoint ??= () => null;
}

export const text = (id: string, value: string) => ({
  id,
  type: "paragraph",
  props: {},
  children: [],
  content: [{ type: "text", text: value, styles: {} }],
});

export const block = text("a", "本文");
export const HTML = '<div data-content-type="calc">x</div>';

/** autoLoad: 自分のノートを描く画面か（false は他人の中身を描く画面） */
export async function mount(
  autoLoad = true,
  content: any[] = [block],
  editable = true,
  extra: Record<string, unknown> = {},
) {
  let editor: any = null;
  const Providers = ({ children }: { children: ReactNode }) => (
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>{children}</LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>
  );
  await act(async () => {
    render(
      <Providers>
        <McpAppAutoLoadContext.Provider value={autoLoad}>
          <SandboxEditor
            blocks={customBlockEntries}
            initialContent={content}
            editable={editable}
            onEditorReady={(e) => (editor = e)}
            {...extra}
          />
        </McpAppAutoLoadContext.Provider>
      </Providers>,
    );
  });
  return editor;
}

export type ClipStore = ReturnType<typeof store>;

export function store(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    get types() {
      return Object.keys(data);
    },
    getData: (t: string) => data[t] ?? "",
    setData: (t: string, v: string) => {
      data[t] = v;
    },
    clearData: () => {
      for (const k of Object.keys(data)) delete data[k];
    },
    items: [],
    files: [],
  };
}

export function fire(editor: any, type: string, key: "clipboardData" | "dataTransfer", value: unknown) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, key, { value });
  editor.prosemirrorView.dom.dispatchEvent(event);
  return event;
}

/** このアプリがコピーしたときと同じ印の付いた中身（ブロックの形） */
export function signedCopy(blocks: string, origin: ClipOrigin = "own", extra: Record<string, string> = {}) {
  const data = store({ "blocknote/html": blocks });
  setClipMark(data as any, origin);
  return { ...data.data, ...extra };
}

/** 文字を選んで掴んだドラッグと同じ印の付いた中身（text/html の写しに印が付く） */
export function signedDrag(html: string, origin: ClipOrigin = "own", extra: Record<string, string> = {}) {
  const data = store({ "text/html": html });
  setDragMark({ dataTransfer: data } as any, origin);
  return { ...data.data, ...extra };
}

/** 印の種類だけを書き換える（中身と鍵はそのまま） */
export const relabel = (mark: string, origin: ClipOrigin) => `${origin}:${mark.slice(mark.indexOf(":") + 1)}`;

export async function copyOf(editor: any, type = "copy") {
  act(() => {
    editor._tiptapEditor.commands.selectAll();
  });
  const data = store();
  act(() => fire(editor, type, "clipboardData", data));
  return data;
}

export const DYNAMIC = ["mcpApp", "calc", "htmlPreview", "python", "bookmark"];
export const flat = (blocks: any[]): any[] => blocks.flatMap((b) => [b, ...flat(b.children ?? [])]);
export const types = (editor: any) => flat(editor.document).map((b) => b.type);
export const dynamicOf = (editor: any) => types(editor).filter((t) => DYNAMIC.includes(t));
/** 文書の中の MCP の画面の門（"" は門なし・"ai" は開くまで読み込まない） */
export const gatesOf = (editor: any) =>
  flat(editor.document)
    .filter((b) => b.type === "mcpApp")
    .map((b) => b.props.openGate);
/** 文書の中の文字（ブロックの順） */
export const textsOf = (editor: any): string[] =>
  flat(editor.document).map((b) =>
    Array.isArray(b.content) ? b.content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("") : "",
  );

export const PANEL =
  '<div data-content-type="mcpApp" data-server="s" data-tool="t" data-resource-uri="ui://x" data-input="{}"></div>';
export const RAW = [PANEL, '<div data-content-type="calc" data-source="a = 1"></div>'];
// 入れ子の閉じ方が崩れた HTML
export const RESHAPE = "<form><math><mtext></form><form><mglyph><style></math>";
export const RESHAPED = RESHAPE + PANEL;
export const inBlock = (content: string) =>
  '<div data-node-type="blockOuter"><div data-node-type="blockContainer">' + content + "</div></div>";

export async function paste(editor: any, data: Record<string, string>, at: "start" | "end" = "end") {
  await act(async () => {
    editor.setTextCursorPosition(editor.document[0], at);
    const dt = { types: Object.keys(data), getData: (t: string) => data[t] ?? "", items: [], files: [] };
    fire(editor, "paste", "clipboardData", dt);
    await new Promise((r) => setTimeout(r, 5));
  });
}

/**
 * 落とす位置。既定は文書の末尾。at は、画面の上の座標（座標で受け口を決める所に見せる値）。
 * afterDispatch は、drop の配送の直後（後始末のタイマーより前）に呼ぶ。
 * 返り値の prevented は、ブラウザの既定の動作（落としたファイルを開く など）を止めたか
 */
export async function drop(
  editor: any,
  data: Record<string, string>,
  options: { pos?: number; files?: File[]; at?: { x: number; y: number }; afterDispatch?: () => void } = {},
) {
  const view = editor.prosemirrorView;
  const pos = options.pos ?? view.state.doc.content.size - 2;
  view.posAtCoords = () => ({ pos, inside: -1 });
  const { x, y } = options.at ?? { x: 1, y: 1 };
  let prevented = false;
  await act(async () => {
    const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: x, clientY: y });
    const files = options.files ?? [];
    const kinds = [...Object.keys(data), ...(files.length ? ["Files"] : [])];
    Object.defineProperty(event, "dataTransfer", {
      value: {
        types: kinds,
        getData: (t: string) => data[t] ?? "",
        items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })),
        files,
      },
    });
    view.dom.dispatchEvent(event);
    prevented = event.defaultPrevented;
    options.afterDispatch?.();
    await new Promise((r) => setTimeout(r, 5));
  });
  return { prevented };
}

/**
 * 重ねている間の dragover を 1 回送る。inside は、座標が入っている要素（ノード）の位置
 * （BlockNote は、これでブロックの「中」へ落とすかを決める）。
 * 返り値の prevented は、落とせる所として受け付けたか。dropEffect は、示した効果（何も示さなければ "unset"）
 */
export async function dragOver(
  editor: any,
  data: Record<string, string>,
  options: { pos?: number; inside?: number; files?: File[]; at?: { x: number; y: number } } = {},
) {
  const view = editor.prosemirrorView;
  const pos = options.pos ?? view.state.doc.content.size - 2;
  view.posAtCoords = () => ({ pos, inside: options.inside ?? -1 });
  // jsdom は配置を持たない（BlockNote は、線を置く親をここから引く）
  if (!view.dom.offsetParent) {
    Object.defineProperty(view.dom, "offsetParent", { configurable: true, get: () => view.dom.parentElement });
  }
  const { x, y } = options.at ?? { x: 1, y: 1 };
  const files = options.files ?? [];
  const transfer = {
    types: [...Object.keys(data), ...(files.length ? ["Files"] : [])],
    getData: (t: string) => data[t] ?? "",
    items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })),
    files,
    dropEffect: "unset",
    effectAllowed: "all",
  };
  let prevented = false;
  await act(async () => {
    const event = new MouseEvent("dragover", { bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    view.dom.dispatchEvent(event);
    prevented = event.defaultPrevented;
    await new Promise((r) => setTimeout(r, 0));
  });
  return { prevented, dropEffect: transfer.dropEffect };
}

/** そのエディタのつまみ（⠿）にあたる要素。本文の外（body の直下）に置き、エディタの持ち物として登録する */
export function handleOf(editor: any | null): HTMLElement {
  const handle = document.body.appendChild(document.createElement("button"));
  handle.setAttribute("data-test-handle", "");
  editor?.registerPortalElement?.(handle);
  return handle;
}

/** 要素から dragstart を始める。返り値は、取り消されたか */
export async function dragStartFrom(target: EventTarget, data: ClipStore): Promise<boolean> {
  let prevented = false;
  await act(async () => {
    const event = new MouseEvent("dragstart", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
    Object.defineProperty(event, "dataTransfer", { value: data });
    target.dispatchEvent(event);
    prevented = event.defaultPrevented;
  });
  return prevented;
}

/** ドラッグを終える（ブラウザは、ドラッグ元の要素に dragend を送る） */
export async function dragEndOn(target: EventTarget) {
  await act(async () => {
    target.dispatchEvent(new Event("dragend", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

/**
 * ドロップの後始末が終わるまで待つ。エディタの土台（tiptap）は、ほかのエディタから運ばれたと読んだ
 * ドロップの 10 ミリ秒後に、元のエディタの選択を消す。落とした直後だけを見ると、この削除を見逃す
 */
export async function afterDropSettles() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

/** そのブロック（blockContainer）を選んだ形にする。つまみで掴んだときと同じ選択 */
export function selectBlock(editor: any, id: string) {
  const view = editor.prosemirrorView;
  let at = -1;
  view.state.doc.descendants((node: any, pos: number) => {
    if (at < 0 && node.type.name === "blockContainer" && node.attrs.id === id) at = pos;
    return at < 0;
  });
  if (at < 0) throw new Error(`block ${id} not found`);
  act(() => {
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
  });
  return at;
}

/** そのブロックの中身（blockContent）だけを選んだ形にする。区切り線などを押して選んだときと同じ選択 */
export function selectBlockContent(editor: any, id: string) {
  const view = editor.prosemirrorView;
  const at = selectBlock(editor, id) + 1;
  act(() => {
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
  });
}

/** いまの選択を、エディタがドラッグに置くのと同じ形にする */
export const selectionHtml = (editor: any): string => {
  const view = editor.prosemirrorView;
  return view.serializeForClipboard(view.state.selection.content()).dom.innerHTML;
};

/**
 * つまみ（⠿）でブロックを掴んで引き始める。BlockNote がするのと同じに、掴んだブロックを選び、
 * その中身をドラッグに置く。返り値のつまみは、終わりに dragEndOn へ渡す
 */
export async function grabByHandle(editor: any, id: string) {
  selectBlock(editor, id);
  const data = store({ "blocknote/html": selectionHtml(editor), "text/html": "<p>x</p>", "text/plain": "x" });
  const handle = handleOf(editor);
  await dragStartFrom(handle, data);
  return { handle, data };
}

/** ブロックの直前の位置（そこへ落とすと、そのブロックの前に入る） */
export function posBefore(editor: any, id: string): number {
  const view = editor.prosemirrorView;
  let at = -1;
  view.state.doc.descendants((node: any, pos: number) => {
    if (at < 0 && node.type.name === "blockContainer" && node.attrs.id === id) at = pos;
    return at < 0;
  });
  return at;
}

/** ドラッグ中の中身の控え（無ければ null） */
export const draggingOf = (editor: any) => editor.prosemirrorView.dragging ?? null;
