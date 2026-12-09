// 本文の抽出（wiki-service）で、content を持たない図・HTML の画面ブロックの source をコードとして含める
import { describe, expect, it } from "vitest";
import { mathBlockText } from "./wiki-service";

describe("mathBlockText（図・HTML の画面）", () => {
  it("diagram は ```mermaid、htmlPreview は ```html のコードとして出す", () => {
    expect(mathBlockText({ type: "diagram", props: { source: "flowchart TD\nA-->B" } })).toBe("```mermaid\nflowchart TD\nA-->B\n```");
    expect(mathBlockText({ type: "htmlPreview", props: { source: "<p>x</p>" } })).toBe("```html\n<p>x</p>\n```");
  });

  it("source に ``` の行があっても、外側のフェンスを長くして閉じさせない", () => {
    const html = mathBlockText({ type: "htmlPreview", props: { source: "<pre>\n```\nx\n```\n</pre>\n# 見出しに見える行" } });
    expect(html.startsWith("````html\n")).toBe(true);
    expect(html.endsWith("\n````")).toBe(true);
    const diagram = mathBlockText({ type: "diagram", props: { source: "A[```]" } });
    expect(diagram.startsWith("````mermaid\n")).toBe(true);
  });

  it("空・文字列でない source は空文字。math は従来どおり", () => {
    expect(mathBlockText({ type: "htmlPreview", props: { source: "  " } })).toBe("");
    // Python ブロックは ```python のコードとして出す
    expect(mathBlockText({ type: "python", props: { code: "print(1)" } })).toBe("```python\nprint(1)\n```");
    expect(mathBlockText({ type: "python", props: { code: "  " } })).toBe("");
    expect(mathBlockText({ type: "diagram", props: { source: 3 } })).toBe("");
    expect(mathBlockText({ type: "math", props: { latex: "x^2" } })).toContain("x^2");
    expect(mathBlockText({ type: "paragraph" })).toBe("");
  });
});
