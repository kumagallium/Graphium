// @vitest-environment jsdom
//
// 目次の見出し集めと、畳んだ節を開いてから移るための処理。

import { describe, it, expect, beforeEach } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, createHeadingBlockSpec } from "@blocknote/core";
import { collapsibleHeadingExtension, collapsibleHeadingKey } from "../collapsible-heading/collapse-plugin";
import { hidingHeadingAt } from "../collapsible-heading/collapse-range";
import { documentSearchExtension } from "../document-search/search-plugin";
import { collectTocItems, revealHeading, sameTocItems } from "./headings";

const h = (level: number, text: string) => ({ type: "heading", props: { level }, content: text });
const p = (text: string) => ({ type: "paragraph", content: text });

function makeEditor(initialContent: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, heading: createHeadingBlockSpec({ allowToggleHeadings: false }) } as any,
  });
  const editor = BlockNoteEditor.create({
    schema,
    initialContent,
    extensions: [documentSearchExtension, collapsibleHeadingExtension({ collapse: "折りたたむ", expand: "展開する" })],
  } as any);
  const el = document.createElement("div");
  document.body.appendChild(el);
  (editor as any).mount(el);
  return editor as any;
}

const idOf = (editor: any, text: string) => collectTocItems(editor).find((i) => i.text === text)!.id;

function toggle(editor: any, id: string) {
  const view = editor._tiptapEditor.view;
  view.dispatch(view.state.tr.setMeta(collapsibleHeadingKey, { type: "toggle", id }));
}

function isHidden(editor: any, id: string): boolean {
  const view = editor._tiptapEditor.view;
  const ranges = collapsibleHeadingKey.getState(view.state)!.ranges;
  let pos = -1;
  view.state.doc.descendants((node: any, at: number) => {
    if (node.type?.name === "blockContainer" && node.attrs?.id === id) pos = at;
    return true;
  });
  return hidingHeadingAt(ranges, pos + 1) !== null;
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("collectTocItems", () => {
  it("H1〜H3 を並び順に集め、本文は拾わない", () => {
    const editor = makeEditor([h(1, "材料"), p("粉と水"), h(2, "粉の配合"), h(3, "全粒粉"), p("2 割"), h(1, "焼く")]);
    expect(collectTocItems(editor).map((i) => [i.level, i.text])).toEqual([
      [1, "材料"],
      [2, "粉の配合"],
      [3, "全粒粉"],
      [1, "焼く"],
    ]);
  });

  it("題が空の見出しも項目になる（呼ぶ側が「無題」を出す）", () => {
    const editor = makeEditor([h(1, ""), h(2, "こねる")]);
    expect(collectTocItems(editor).map((i) => i.text)).toEqual(["", "こねる"]);
  });

  it("エディタが無ければ空", () => {
    expect(collectTocItems(null)).toEqual([]);
  });
});

describe("sameTocItems", () => {
  it("題が変わったら違うと判定する", () => {
    const a = [{ id: "x", text: "材料", level: 1 as const }];
    expect(sameTocItems(a, [{ id: "x", text: "材料", level: 1 }])).toBe(true);
    expect(sameTocItems(a, [{ id: "x", text: "材料と道具", level: 1 }])).toBe(false);
    expect(sameTocItems(a, [])).toBe(false);
  });
});

describe("revealHeading", () => {
  it("畳んだ節の中の見出しは、外側を開いて見えるようにする", () => {
    const editor = makeEditor([h(1, "発酵"), p("一次"), h(2, "見きわめ方"), p("指で押す"), h(1, "焼く")]);
    const outer = idOf(editor, "発酵");
    const inner = idOf(editor, "見きわめ方");
    toggle(editor, outer);
    expect(isHidden(editor, inner)).toBe(true);

    expect(revealHeading(editor, inner)).toEqual([outer]);
    expect(isHidden(editor, inner)).toBe(false);
  });

  it("二重に畳まれていても、見えるまで開く", () => {
    const editor = makeEditor([h(1, "発酵"), h(2, "見きわめ方"), h(3, "指で押す"), p("戻りを見る"), h(1, "焼く")]);
    const outer = idOf(editor, "発酵");
    const middle = idOf(editor, "見きわめ方");
    const inner = idOf(editor, "指で押す");
    toggle(editor, middle);
    toggle(editor, outer);

    revealHeading(editor, inner);
    expect(isHidden(editor, inner)).toBe(false);
  });

  it("見えている見出しでは何も開かない", () => {
    const editor = makeEditor([h(1, "発酵"), p("一次"), h(1, "焼く"), p("230 度")]);
    toggle(editor, idOf(editor, "焼く"));
    expect(revealHeading(editor, idOf(editor, "発酵"))).toEqual([]);
    expect(collapsibleHeadingKey.getState(editor._tiptapEditor.state)!.collapsed.size).toBe(1);
  });
});
