// Python の docstring の後ろが文字列の色にならないことの検査（shiki-python-fix.ts）
import { describe, expect, it } from "vitest";
import { createGraphiumHighlighter } from "./shiki-bundle";

/** 最後の空でない行の、各片の色 */
async function lastLineColors(code: string): Promise<string[]> {
  const h = await createGraphiumHighlighter();
  await h.loadLanguage("python");
  const lines = h.codeToTokens(code, { lang: "python", theme: "min-light" }).tokens.filter((l) => l.length > 0);
  return lines[lines.length - 1].map((t) => t.color ?? "");
}

const COMMENT_GRAY = "#C2C3C5";

describe("Python の docstring", () => {
  it.each([
    ["関数の先頭の \"\"\"", 'def f():\n    """Doc."""\n    return 1\n'],
    ["関数の先頭の '''", "def f():\n    '''Doc.'''\n    return 1\n"],
    ["複数行の docstring", 'def f():\n    """Doc\n    more."""\n    return 1\n'],
    ["モジュールの先頭", '"""Mod."""\nimport os\n'],
    ["中に別の引用符を含む", 'def f():\n    """It\'s "ok"."""\n    return 1\n'],
  ])("%s のあとの行は文字列の色にならない", async (_label, code) => {
    const colors = await lastLineColors(code);
    expect(colors.length).toBeGreaterThan(1);
    expect(colors).not.toContain(COMMENT_GRAY);
  });

  it("閉じていない docstring は最後まで文字列のまま", async () => {
    const colors = await lastLineColors('def f():\n    """Doc\n    return 1\n');
    expect(colors.every((c) => c === COMMENT_GRAY)).toBe(true);
  });
});
