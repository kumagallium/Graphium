// @vitest-environment jsdom
// 外から来た Markdown から、開いただけで動くブロックが作られないこと。
// 貼り付けとドロップは src/base/editor.clipboard-mark.test.tsx（描ける画面つきのエディタ）で見る。
import { describe, expect, it, vi } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import { customBlockEntries } from "../blocks/registry";
import { inlineMathSpecs } from "../features/inline-math/spec";
import { scriptStyleSpecs } from "../base/script-styles";
import { parseMarkdownToBlocksWithMath } from "../features/math/markdown-math";
import { sanitizeForeignHtml } from "./foreign-html";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("./pdfjs-config", () => ({}));

const DYNAMIC = ["mcpApp", "calc", "htmlPreview", "python", "bookmark"];

function makeEditor() {
  const schema = BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      ...Object.fromEntries(customBlockEntries.map((b) => [b.type, typeof b.spec === "function" ? b.spec() : b.spec])),
    } as any,
    inlineContentSpecs: { ...defaultInlineContentSpecs, ...inlineMathSpecs } as any,
    styleSpecs: { ...defaultStyleSpecs, ...scriptStyleSpecs } as any,
  });
  const editor = BlockNoteEditor.create({ schema } as any) as any;
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  return editor;
}

const flat = (blocks: any[]): any[] => blocks.flatMap((b) => [b, ...flat(b.children ?? [])]);
const types = (blocks: any[]) => flat(blocks).map((b) => b.type);
const dynamicOf = (blocks: any[]) => types(blocks).filter((t) => DYNAMIC.includes(t));

const RAW = [
  '<div data-content-type="mcpApp" data-server="s" data-tool="t" data-resource-uri="ui://x" data-input="{}"></div>',
  '<div data-content-type="calc" data-source="a = 1"></div>',
  '<div data-content-type="htmlPreview" data-source="x"></div>',
  '<div data-content-type="python" data-code="1"></div>',
];

describe("Markdown から動くブロックを作らない", () => {
  it.each([
    ["本文", RAW.join("\n\n")],
    ["脚注の定義", `本文[^a]\n\n[^a]: ${RAW[0]}`],
    ["参照の定義", `本文\n\n[zz]: ${RAW[0]}`],
    ["表のセル", `| a |\n| - |\n| ${RAW[1]} |`],
    ["入れ子のリスト", `- 親\n  - 子\n\n    ${RAW[2]}`],
  ])("%s", (_name, md) => {
    expect(dynamicOf(parseMarkdownToBlocksWithMath(makeEditor(), md))).toEqual([]);
  });

  it("数式・図・表・画像・上付き下付きは今までどおり", () => {
    const blocks = parseMarkdownToBlocksWithMath(
      makeEditor(),
      "$$ E = mc^2 $$\n\n```mermaid\nflowchart TD\n  A-->B\n```\n\n| a |\n| - |\n| 1 |\n\n![x](https://example.com/a.png)\n\n10<sup>5</sup>",
    );
    expect(types(blocks)).toEqual(expect.arrayContaining(["math", "diagram", "table", "image", "paragraph"]));
    expect(JSON.stringify(blocks)).toContain("sup");
  });
});

describe("外から来た HTML の data-*", () => {
  it("data-* だけを外す", () => {
    const html = '<div data-content-type="calc" class="a"><a href="https://e.com" data-x="1">t</a></div>';
    expect(sanitizeForeignHtml(html, { math: true, inlineMath: true, diagram: true })).toBe(
      '<div class="a"><a href="https://e.com">t</a></div>',
    );
  });
});
