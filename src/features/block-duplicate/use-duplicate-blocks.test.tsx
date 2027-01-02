// @vitest-environment jsdom
// ⌘D・メニューの複製を実物の BlockNote で確かめる。本文の印の entityId が元と重なると、
// 欄で片方の値を直したときに元のステップの値まで書き換わる。
import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { BlockNoteContext } from "@blocknote/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { useDuplicateBlocks } from "./use-duplicate-blocks";
import { LabelStoreProvider, useLabelStore } from "../context-label/store";
import { LinkStoreProvider } from "../block-link/store";
import { MediaInlineLabelProvider, useMediaInlineLabelStore } from "../inline-label/media-store";
import { mount, setupClipDom, flat } from "../block-lifecycle/editor-clip.test-helpers";
import { parseAttributeBinding } from "../inline-label/attribute-binding";

beforeAll(setupClipDom);
afterEach(cleanup);

const mark = (text: string, styles: Record<string, unknown>) => ({ type: "text", text, styles });

const stepDoc = () => [
  {
    id: "s1",
    type: "step",
    content: [mark("焼成", {})],
    children: [
      {
        id: "p1",
        type: "paragraph",
        content: [
          mark("粉末", { inlineMaterial: "ent_material_a" }),
          mark(" ", {}),
          mark("温度: 900 ℃", { inlineAttribute: "ent_attribute_a@ent_material_a" }),
          mark(" ", {}),
          mark("@別のノート", { textColor: "blue" }),
        ],
      },
      { id: "m1", type: "paragraph", content: [mark("秤量値 ", {}), mark("1 g", { inlineAttribute: "ent_attribute_m@ent_media_x" })] },
    ],
  },
];

async function setup() {
  const editor = await mount(true, stepDoc());
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BlockNoteContext.Provider value={{ editor } as any}>
      <LabelStoreProvider>
        <LinkStoreProvider>
          <MediaInlineLabelProvider>{children}</MediaInlineLabelProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </BlockNoteContext.Provider>
  );
  const hook = renderHook(
    () => ({ duplicate: useDuplicateBlocks(), media: useMediaInlineLabelStore(), labels: useLabelStore() }),
    { wrapper },
  );
  return { editor, hook };
}

const inlines = (block: any): any[] => (Array.isArray(block.content) ? block.content : []);
const stylesOf = (blocks: any[], key: string): string[] =>
  flat(blocks).flatMap((b) => inlines(b).flatMap((c: any) => (c.styles?.[key] ? [c.styles[key]] : [])));

describe("複製と本文の印", () => {
  it("複製した側の印は新しい ID になり、値の付き先は複製した側の物を指す。@リンクは残る", async () => {
    const { editor, hook } = await setup();
    act(() => hook.result.current.media.setLabel("m1", { label: "material", entityId: "ent_media_x" }));
    let inserted: string[] = [];
    await act(async () => {
      inserted = hook.result.current.duplicate(["s1"]);
    });
    const [original, copy] = editor.document.filter((b: any) => b.type === "step");
    expect(copy.id).toBe(inserted[0]);
    expect(stylesOf([original], "inlineMaterial")).toEqual(["ent_material_a"]);
    const [material] = stylesOf([copy], "inlineMaterial");
    expect(material).not.toBe("ent_material_a");
    const [value, mediaValue] = stylesOf([copy], "inlineAttribute").map(parseAttributeBinding);
    expect(value.entityId).not.toBe("ent_attribute_a");
    expect(value.parentEntityId).toBe(material);
    // 画像に付けた物を指す値は、複製した画像の物を指す
    const copiedMedia = hook.result.current.media.getLabel(flat([copy])[2].id)!;
    expect(copiedMedia.entityId).not.toBe("ent_media_x");
    expect(mediaValue.parentEntityId).toBe(copiedMedia.entityId);
    expect(flat([copy]).flatMap((b) => inlines(b)).some((c: any) => c.text === "@別のノート" && c.styles.textColor === "blue")).toBe(true);
    // 元は変わらない
    expect(stylesOf([original], "inlineAttribute")).toEqual([
      "ent_attribute_a@ent_material_a",
      "ent_attribute_m@ent_media_x",
    ]);
  });

  it("取り消し 1 回で複製が全部戻る（印を直す前の状態に止まらない）", async () => {
    const { editor, hook } = await setup();
    const before = JSON.stringify(editor.document);
    // 取り消しの区切りが時間で分かれないことを見るため、直前の操作とは離す
    await new Promise((r) => setTimeout(r, 600));
    await act(async () => {
      hook.result.current.duplicate(["s1"]);
    });
    await act(async () => {
      editor.undo();
    });
    expect(JSON.stringify(editor.document)).toBe(before);
  });
});
