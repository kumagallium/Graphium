// @vitest-environment jsdom
//
// 目次の見出し集めと、畳んだ節を開いてから移るための処理。

import { describe, it, expect, beforeEach } from "vitest";
import {
  BlockNoteEditor,
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  createBlockSpec,
  createHeadingBlockSpec,
} from "@blocknote/core";
import { collapsibleHeadingExtension, collapsibleHeadingKey } from "../collapsible-heading/collapse-plugin";
import { hidingHeadingAt } from "../collapsible-heading/collapse-range";
import { documentSearchExtension } from "../document-search/search-plugin";
import { inlineMathSpecs } from "../inline-math/spec";
import { inlineContentToText } from "../markdown-export/inline-text";
import { collectTocItems, revealHeading, sameTocItems } from "./headings";

const h = (level: number, text: string) => ({ type: "heading", props: { level }, content: text });
const p = (text: string) => ({ type: "paragraph", content: text });
const s = (title: string, children: any[] = []) => ({ type: "step", content: title, children });

// 本物のステップは React の部品なので、題と子を持つ同じ形の最小のブロックで代える
const testStepBlock = createBlockSpec(
  { type: "step", propSchema: {}, content: "inline" },
  {
    render: () => {
      const dom = document.createElement("div");
      const contentDOM = document.createElement("div");
      dom.appendChild(contentDOM);
      return { dom, contentDOM };
    },
  },
);

function makeEditor(initialContent: any[]) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, heading: createHeadingBlockSpec({ allowToggleHeadings: false }), step: testStepBlock() } as any,
    inlineContentSpecs: { ...defaultInlineContentSpecs, ...inlineMathSpecs } as any,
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

  it("題の文字は、id で引き直したブロックから読むのと同じ（リンク・飾り・文中の数式・入れ子の中の見出しも）", () => {
    const styled = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
    const editor = makeEditor([
      { type: "heading", props: { level: 1 }, content: [styled("粉の "), styled("配合", { bold: true }), styled(" と水", { italic: true })] },
      { type: "heading", props: { level: 2 }, content: [styled("参考: "), { type: "link", href: "https://example.com/a", content: [styled("製パンの基礎")] }] },
      {
        type: "bulletListItem",
        content: "手順",
        children: [{ type: "heading", props: { level: 3 }, content: [styled("  二次  発酵 ", { code: true })] }],
      },
      // 文中の数式は文字を持たない要素なので、ブロックから読まないと題から抜ける
      {
        type: "heading",
        props: { level: 2 },
        content: [styled("加水率 "), { type: "inlineMath", props: { latex: "w = 0.72" } }, styled(" で焼く")],
      },
    ]);
    const items = collectTocItems(editor);
    expect(items.map((i) => i.text)).toEqual(["粉の 配合 と水", "参考: 製パンの基礎", "二次 発酵", "加水率 $w = 0.72$ で焼く"]);
    for (const item of items) {
      const byId = inlineContentToText(editor.getBlock(item.id)?.content ?? []).replace(/\s+/g, " ").trim();
      expect(item.text).toBe(byId);
    }
  });

  it("エディタが無ければ空", () => {
    expect(collectTocItems(null)).toEqual([]);
  });
});
describe("collectTocItems（ステップ）", () => {
  const row = (i: any) => [i.kind ?? "heading", i.level, i.text, i.stepNumber ?? null];

  it("ステップは直前の見出しの 1 段下に、ノート全体の通し番号で並ぶ", () => {
    const editor = makeEditor([
      h(1, "材料"),
      h(1, "工程"),
      s("生地をこねる", [p("10 分")]),
      s("一次発酵"),
      h(1, "分析"),
      h(2, "断面"),
      s("切って撮影する"),
    ]);
    expect(collectTocItems(editor).map(row)).toEqual([
      ["heading", 1, "材料", null],
      ["heading", 1, "工程", null],
      ["step", 2, "生地をこねる", 1],
      ["step", 2, "一次発酵", 2],
      ["heading", 1, "分析", null],
      ["heading", 2, "断面", null],
      ["step", 3, "切って撮影する", 3],
    ]);
  });

  it("見出しの無いノートでは、ステップが 1 段目になる", () => {
    const editor = makeEditor([s("量る"), p("メモ"), s("こねる"), s("焼く")]);
    expect(collectTocItems(editor).map(row)).toEqual([
      ["step", 1, "量る", 1],
      ["step", 1, "こねる", 2],
      ["step", 1, "焼く", 3],
    ]);
  });

  it("題が既定の「ステップ N」なら番号を渡さない（数えはする）", () => {
    const editor = makeEditor([s("ステップ 1"), s("Step 2"), s("焼く")]);
    expect(collectTocItems(editor).map((i) => [i.text, i.stepNumber])).toEqual([
      ["ステップ 1", null],
      ["Step 2", null],
      ["焼く", 3],
    ]);
  });

  it("ステップの中の見出しはステップの 1 段下。ステップを出たら元の段に戻る", () => {
    const editor = makeEditor([
      h(1, "工程"),
      s("一次発酵", [h(1, "見きわめ方"), p("指で押す"), h(3, "温度")]),
      h(2, "補足"),
      s("焼く"),
    ]);
    expect(collectTocItems(editor).map(row)).toEqual([
      ["heading", 1, "工程", null],
      ["step", 2, "一次発酵", 1],
      ["heading", 3, "見きわめ方", null],
      ["heading", 3, "温度", null],
      ["heading", 2, "補足", null],
      ["step", 3, "焼く", 2],
    ]);
  });

  it("3 段目のステップの中の見出しと、ステップの中のステップは載せない", () => {
    const editor = makeEditor([
      h(1, "A"),
      h(2, "B"),
      s("深いステップ", [h(1, "載らない見出し"), s("中のステップ")]),
      s("次のステップ"),
    ]);
    expect(collectTocItems(editor).map(row)).toEqual([
      ["heading", 1, "A", null],
      ["heading", 2, "B", null],
      ["step", 3, "深いステップ", 1],
      ["step", 3, "次のステップ", 2],
    ]);
  });
});


describe("sameTocItems", () => {
  it("題が変わったら違うと判定する", () => {
    const a = [{ id: "x", text: "材料", level: 1 as const }];
    expect(sameTocItems(a, [{ id: "x", text: "材料", level: 1 }])).toBe(true);
    expect(sameTocItems(a, [{ id: "x", text: "材料と道具", level: 1 }])).toBe(false);
    expect(sameTocItems(a, [])).toBe(false);
    // 見出しがステップに変わった・番号が変わったときも描き直す
    expect(sameTocItems(a, [{ id: "x", text: "材料", level: 1, kind: "step", stepNumber: 1 }])).toBe(false);
    const st = [{ id: "x", text: "材料", level: 1 as const, kind: "step" as const, stepNumber: 1 }];
    expect(sameTocItems(st, [{ ...st[0], stepNumber: 2 }])).toBe(false);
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
