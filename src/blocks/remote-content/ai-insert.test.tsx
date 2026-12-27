// @vitest-environment jsdom
// AI の出力を差し込んだときに、外部画像を自動で取りに行かないことの回帰ガード。
// 実物のエディタと実物の取り込み hook を使い、image-proxy への要求（fetch）の回数を見る。

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { BlockNoteEditor } from "@blocknote/core";
import { parseMarkdownToBlocksWithMath } from "../../features/math/markdown-math";
import { useRemoteImageImport } from "./use-remote-image-import";
import { holdRemoteImages, parseAiMarkdownToBlocks, resetHeldRemoteImages } from "./ai-insert";
import { resetRemoteContentGate } from "./store";

vi.mock("../../lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/platform")>()),
  isTauri: () => true,
  apiBase: () => "http://api.test/api",
}));

const URL_A = "https://tracker.example/p.png?d=secret";
const MD = `まとめ\n\n![](${URL_A})\n\n- 項目\n\n  ![](https://tracker.example/nested.png)\n`;

const fetchMock = vi.fn(async () => new Response("no", { status: 502 }));

beforeEach(() => {
  resetHeldRemoteImages();
  resetRemoteContentGate();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetRemoteContentGate();
});

async function settle() {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

function makeEditor() {
  const editor = BlockNoteEditor.create({
    initialContent: [
      { type: "heading", content: "見出し" },
      { type: "paragraph", content: "本文" },
    ],
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  editor.mount(host);
  return editor as any;
}

/** 開いた直後の基準を取ったうえで返す（基準を取る前に入った画像はもともと対象外なので） */
function openWithHook(editor: any) {
  const uploadFile = vi.fn(async () => "local-media://x");
  const editorRef = { current: editor } as any;
  const hook = renderHook(() => useRemoteImageImport({ editorRef, scope: "s", uploadFile }));
  act(() => hook.result.current.scan());
  return hook;
}

async function scan(hook: ReturnType<typeof openWithHook>) {
  await act(async () => {
    hook.result.current.scan();
    await settle();
  });
}

const images = (editor: any) => {
  const out: any[] = [];
  const walk = (bs: any[]) => bs.forEach((b) => { if (b.type === "image") out.push(b); walk(b.children ?? []); });
  walk(editor.document);
  return out;
};

describe("AI の出力の差し込みでは image-proxy を呼ばない", () => {
  const cases: Record<string, (editor: any, blocks: any[]) => void> = {
    "末尾に挿入（composer・チャットの挿入）": (e, blocks) =>
      e.insertBlocks(blocks, e.document[e.document.length - 1], "after"),
    "見出しの下に挿入": (e, blocks) => e.insertBlocks(blocks, e.document[0], "after"),
    "置き換え": (e, blocks) => {
      const target = e.document[1];
      e.insertBlocks(blocks, target, "before");
      e.removeBlocks([target.id]);
    },
    "手順の子として差し替え": (e, blocks) => e.updateBlock(e.document[1], { children: blocks }),
  };

  for (const [name, insert] of Object.entries(cases)) {
    it(name, async () => {
      const editor = makeEditor();
      const hook = openWithHook(editor);
      insert(editor, parseAiMarkdownToBlocks(editor, MD));
      await scan(hook);
      expect(images(editor).length).toBeGreaterThan(0);
      expect(fetchMock).not.toHaveBeenCalled();
      // URL は残る（押して読み込めるように）
      expect(JSON.stringify(editor.document)).toContain(URL_A);
    });
  }

  it("ブロックで届く修正案（差し込む前に控える）", async () => {
    const editor = makeEditor();
    const hook = openWithHook(editor);
    const proposal = [{ type: "paragraph", children: [{ type: "image", props: { url: URL_A } }] }];
    holdRemoteImages(proposal);
    editor.insertBlocks(proposal, editor.document[0], "after");
    await scan(hook);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("複製・移動で入り直しても、開き直しても取りに行かない", async () => {
    const editor = makeEditor();
    const hook = openWithHook(editor);
    editor.insertBlocks(parseAiMarkdownToBlocks(editor, MD), editor.document[0], "after");
    await scan(hook);
    const copy = { type: "image", props: { ...images(editor)[0].props } };
    editor.insertBlocks([copy], editor.document[0], "after");
    await scan(hook);
    hook.unmount();
    const reopened = openWithHook(editor);
    await scan(reopened);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("利用者の貼り付けで入った画像は今までどおり取りに行く", async () => {
    const editor = makeEditor();
    const hook = openWithHook(editor);
    const blocks = parseMarkdownToBlocksWithMath(editor, "![](https://web.example/photo.png)");
    editor.insertBlocks(blocks, editor.document[0], "after");
    await scan(hook);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/url/image-proxy?url=");
  });
});

// 差し込み口は大きな画面の中にあって単体で呼べないので、配線はソースで固定する
describe("AI の差し込み口の配線", () => {
  const src = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

  it("AI の出力を扱う画面は、素の Markdown 解析を直接呼ばない", () => {
    for (const file of ["note-app.tsx", "features/paper-notes/PaperNotesDialog.tsx"]) {
      expect(src(file)).not.toContain("parseMarkdownToBlocksWithMath");
      expect(src(file)).toContain("parseAiMarkdownToBlocks");
    }
  });

  it("修正案を当てる前に画像を控える", () => {
    const app = src("note-app.tsx");
    const held = app.indexOf("holdRemoteImages(blocks);");
    expect(held).toBeGreaterThan(0);
    expect(app.indexOf("diffBlocksToOps(editor.document, blocks)")).toBeGreaterThan(held);
  });
});
