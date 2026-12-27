// @vitest-environment jsdom
//
// 文字列でない url でも、外部読み込みの同意を通らずに取得先を作らないこと。
//
// ノートの JSON は他人が作れる（共有フォルダのノート・取り込んだファイル）。url を
// `["https://…"]` のような配列で書くと、`img.src = 配列` は DOM の側で文字列になり、
// そのまま取りに行く。関門が「文字列でない＝URL が無い」と読むと、開いただけで相手へ
// 要求が出る（開いた時刻と IP が伝わる）。関門は DOM と同じ読み方で見る。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  BlockNoteEditor,
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import { gatedImageBlock, gatedMediaBlockEntries } from "./gated-media-spec";
import { allowRemoteContentFor, resetRemoteContentGate, setEditorRemoteScope } from "./store";

const REMOTE_URL = "https://tracker.example/pixel/abc123.png";

/** DOM のどこかに外の URL が「取得先」として載っていないか */
function remoteSources(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll("*"))
    .flatMap((el) => [el.getAttribute("src"), el.getAttribute("href"), el.getAttribute("data"), el.getAttribute("poster")])
    .filter((v): v is string => typeof v === "string" && /tracker\.example/.test(v));
}

function mountWithBlocks(scope: string, blocks: unknown[]) {
  const customSpecs = Object.fromEntries(gatedMediaBlockEntries.map((b) => [b.type, b.spec]));
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, ...customSpecs } as never,
    styleSpecs: { ...defaultStyleSpecs } as never,
  });
  const editor = BlockNoteEditor.create({ schema: schema as never, initialContent: blocks as never });
  setEditorRemoteScope(editor, scope);
  const host = document.createElement("div");
  document.body.appendChild(host);

  // 作ったが挿さなかった要素（挿さなくても src を入れた時点で取りに行く）も捕まえる
  const made: Element[] = [];
  const original = document.createElement.bind(document);
  const spy = vi.spyOn(document, "createElement").mockImplementation(((tag: string, ...rest: unknown[]) => {
    const el = (original as (t: string, ...r: unknown[]) => HTMLElement)(tag, ...rest);
    made.push(el);
    return el;
  }) as never);
  try {
    (editor as unknown as { mount: (el: HTMLElement) => void }).mount(host);
  } finally {
    spy.mockRestore();
  }
  const fetched = made
    .map((el) => el.getAttribute("src") ?? "")
    .filter((src) => /tracker\.example/.test(src));
  return { editor, host, fetched };
}

beforeEach(() => {
  resetRemoteContentGate();
  localStorage.clear();
});

afterEach(() => {
  resetRemoteContentGate();
  localStorage.clear();
  document.body.replaceChildren();
});

describe("文字列でない url は、同意まで取得先を作らない", () => {
  const shapes: [string, unknown][] = [
    ["要素 1 つの配列", [REMOTE_URL]],
    ["入れ子の配列", [[REMOTE_URL]]],
    ["要素 2 つの配列", [REMOTE_URL, "x"]],
  ];

  for (const type of ["image", "video", "audio"] as const) {
    for (const [label, url] of shapes) {
      it(`${type}: ${label}`, () => {
        const { host, fetched } = mountWithBlocks(`note-${type}-${label}`, [{ type, props: { url } }]);
        expect(fetched).toEqual([]);
        expect(remoteSources(host)).toEqual([]);
      });
    }
  }

  it("検査が空振りしていない: 文字列の外部 URL は、同意のあとで取得先になる", async () => {
    const { host } = mountWithBlocks("note-allow", [{ type: "image", props: { url: REMOTE_URL } }]);
    expect(remoteSources(host)).toEqual([]);
    allowRemoteContentFor("note-allow");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(remoteSources(host).length).toBeGreaterThan(0);
  });

  it("render を直に呼んでも（読み込みの整えを通らない経路）、配列の url は止まる", () => {
    const editor = {
      isEditable: true,
      domElement: document.createElement("div"),
      updateBlock: vi.fn(),
      onUploadStart: () => () => {},
      dictionary: {
        file_blocks: {
          add_button_text: { file: "Add file", image: "Add image", video: "Add video", audio: "Add audio" },
        },
      },
    };
    setEditorRemoteScope(editor, "note-direct");
    const block = {
      id: "b1",
      type: "image",
      props: { url: [REMOTE_URL], name: "", caption: "", showPreview: true, backgroundColor: "default" },
    };
    const result = (gatedImageBlock.spec as any).implementation.render.call(
      { blockContentDOMAttributes: {}, renderType: "nodeView", props: undefined },
      block,
      editor,
    );
    expect(remoteSources(result.dom as HTMLElement)).toEqual([]);
    expect((result.dom as HTMLElement).querySelector("img")).toBeNull();
    expect((result.dom as HTMLElement).querySelector("[data-remote-content-blocked]")).not.toBeNull();
  });

  it("書き出し用の HTML でも、配列の url は img にならない", () => {
    const editor = { isEditable: true, domElement: document.createElement("div") };
    setEditorRemoteScope(editor, "note-export");
    const block = {
      id: "b1",
      type: "image",
      props: { url: [REMOTE_URL], name: "", caption: "", showPreview: true, backgroundColor: "default" },
    };
    const out = (gatedImageBlock.spec as any).implementation.toExternalHTML.call(
      { blockContentDOMAttributes: {}, renderType: "dom", props: undefined },
      block,
      editor,
      { nestingLevel: 0 },
    );
    const root = document.createElement("div");
    if (out?.dom) root.appendChild(out.dom as Node);
    expect(root.querySelector("img")).toBeNull();
  });
});
