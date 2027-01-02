// @vitest-environment jsdom
// 手書きの画像の書き直し: 画像 → 欄 → 画像で、id・説明文・表示幅・注釈が残ること

import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { afterEach, describe, expect, it } from "vitest";
import { inkBlock } from "../../blocks/ink";
import { requiredDocumentLevel } from "../../lib/document-required-level";
import { pruneImageAnnotations } from "../image-annotations/store";
import type { ImageAnnotation } from "../image-annotations/types";
import { replaceImageWithInk } from "./InkRewriteToolbarButton";
import { replaceInkWithImage } from "./insert-ink-image";

const ink = { strokes: [{ color: "#000000", width: 2, points: [{ x: 1, y: 1, p: 0.5 }] }], height: 300, zoom: 1 } as any;
const annotations = { img: [{ id: "a", kind: "text", x: 0.1, y: 0.1, text: "x", size: "m", color: "red" }] as unknown as ImageAnnotation[] };

let mounted: { unmount: () => void } | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.body.innerHTML = "";
});

function makeEditor() {
  const spec = inkBlock.spec as any;
  const editor: any = BlockNoteEditor.create({
    schema: BlockNoteSchema.create({
      blockSpecs: { ...defaultBlockSpecs, ink: typeof spec === "function" ? spec() : spec },
    }) as any,
    initialContent: [
      { id: "img", type: "image", props: { url: "local-media://old", name: "a.png", caption: "炉の配置", previewWidth: 333 } },
      { id: "p", type: "paragraph" },
    ] as any,
  });
  const el = document.createElement("div");
  document.body.append(el);
  editor.mount(el);
  mounted = editor;
  return editor;
}

describe("手書きの画像の書き直し", () => {
  it("欄にしている間も注釈を保存し、書き終えると説明文と表示幅が戻る", () => {
    const editor = makeEditor();
    expect(replaceImageWithInk(editor, "img", ink)).toBe(true);
    expect(editor.getBlock("img").type).toBe("ink");
    expect(pruneImageAnnotations(annotations, editor.document)).toEqual(annotations);
    expect(requiredDocumentLevel({ pages: [{ blocks: editor.document }] })).toBe(15);

    expect(replaceInkWithImage(editor, "img", { url: "local-media://new", name: "b.png", cssWidth: 600 })).toBe(true);
    expect(editor.getBlock("img").props).toMatchObject({ url: "local-media://new", caption: "炉の配置", previewWidth: 333 });
    expect(pruneImageAnnotations(annotations, editor.document)).toEqual(annotations);
    expect(requiredDocumentLevel({ pages: [{ blocks: editor.document }] })).toBe(6);
  });

  it("途中で取り消すと元の画像に戻り、遅れて届いた書き終えは上書きしない", () => {
    const editor = makeEditor();
    replaceImageWithInk(editor, "img", ink);
    editor.undo();
    expect(editor.getBlock("img").props).toMatchObject({ url: "local-media://old", caption: "炉の配置", previewWidth: 333 });
    expect(replaceInkWithImage(editor, "img", { url: "local-media://new", name: "b.png", cssWidth: 600 })).toBe(false);
  });

  it("新しく書いた欄は、注釈を持てるブロックに数えない", () => {
    expect(pruneImageAnnotations(annotations, [{ id: "img", type: "ink", props: {} }])).toBeUndefined();
  });
});
