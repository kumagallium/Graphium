// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { liftMermaidBlocks } from "./lift-mermaid";
import { parseMarkdownToBlocksWithMath } from "../math/markdown-math";

const code = (language: string, text: string, children: any[] = []) => ({
  id: "c", type: "codeBlock", props: { language }, content: [{ type: "text", text, styles: {} }], children,
});

describe("liftMermaidBlocks", () => {
  it("言語が mermaid のコードブロックだけ diagram にする（入れ子も）", () => {
    const out = liftMermaidBlocks([code("mermaid", "a --> b", [code("js", "x")]), code("js", "y")]);
    expect(out[0]).toMatchObject({ id: "c", type: "diagram", props: { source: "a --> b", kind: "mermaid" } });
    expect(out[1].type).toBe("codeBlock");
  });

  it("Markdown の貼り付け・取り込みの経路（parseMarkdownToBlocksWithMath）で diagram になる", () => {
    const editor = BlockNoteEditor.create({ schema: BlockNoteSchema.create({ blockSpecs: defaultBlockSpecs }) });
    const blocks = parseMarkdownToBlocksWithMath(editor, "前\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n```js\nlet a;\n```");
    const d = blocks.find((b) => b.type === "diagram");
    expect(d?.props).toEqual({ source: "flowchart TD\n  A --> B", kind: "mermaid" });
    expect(blocks.some((b) => b.type === "codeBlock")).toBe(true);
  });
});

describe("```html は取り込みでも貼り付けでもコードブロックのまま（動かせるブロックに変えない）", () => {
  it("parseMarkdownToBlocksWithMath は html のフェンスを codeBlock のまま返す", () => {
    const editor = BlockNoteEditor.create({ schema: BlockNoteSchema.create({ blockSpecs: defaultBlockSpecs }) });
    const blocks = parseMarkdownToBlocksWithMath(editor, "```html\n<p>x</p>\n```");
    expect(blocks.some((b) => b.type === "htmlPreview")).toBe(false);
    expect(blocks.some((b) => b.type === "codeBlock")).toBe(true);
  });
});
