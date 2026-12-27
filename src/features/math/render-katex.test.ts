// 数式の描画の上限。長い式は描かない（描くと、開くたびに画面が固まるノートになる）

import { describe, expect, it, vi } from "vitest";
import katex from "katex";
import { FOREIGN_LATEX_MAX } from "../../lib/foreign-html";
import { MATH_MAX_SOURCE_CHARS, renderMath } from "./render-katex";

describe("renderMath", () => {
  it("ふつうの式を描く", () => {
    const { html, error } = renderMath("x^2 + y^2", true);
    expect(error).toBeNull();
    expect(html).toContain("katex");
  });

  it("空の式は、描かずエラーにもしない", () => {
    expect(renderMath("   ", false)).toEqual({ html: null, error: null });
  });

  it("解釈できない式は、投げずにエラーを返す", () => {
    const { html, error } = renderMath("\\frac{1}{", true);
    expect(html).toBeNull();
    expect(error).toBeTruthy();
  });

  it("上限ちょうどの式は描く", () => {
    const { html, error } = renderMath("z".repeat(MATH_MAX_SOURCE_CHARS), false);
    expect(error).toBeNull();
    expect(html).toContain("katex");
  });

  it("上限を越えた式は、KaTeX に渡さずエラーを返す", () => {
    const render = vi.spyOn(katex, "renderToString");
    try {
      const { html, error } = renderMath("z".repeat(MATH_MAX_SOURCE_CHARS + 1), true);
      expect(html).toBeNull();
      expect(error).toBeTruthy();
      expect(render).not.toHaveBeenCalled();
    } finally {
      render.mockRestore();
    }
  });

  it("前後の空白は長さに数えない", () => {
    const padded = `${" ".repeat(50)}${"z".repeat(MATH_MAX_SOURCE_CHARS)}${"\n".repeat(50)}`;
    expect(renderMath(padded, false).error).toBeNull();
  });

  it("入れ子が深すぎる式でも、投げずにエラーを返す", () => {
    const deep = `${"{".repeat(5000)}x${"}".repeat(5000)}`;
    const { html, error } = renderMath(deep, true);
    expect(html).toBeNull();
    expect(error).toBeTruthy();
  });

  it("外の HTML から読み戻す式の上限は、描ける長さを越えない", () => {
    expect(FOREIGN_LATEX_MAX).toBeLessThanOrEqual(MATH_MAX_SOURCE_CHARS);
  });
});
