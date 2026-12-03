import { describe, expect, it } from "vitest";
import { fenceLengthFor, fencedCode } from "./code-fence";

describe("code-fence", () => {
  it("中の最長のバッククォートより長いフェンスにする（最低 3）", () => {
    expect(fenceLengthFor("a")).toBe(3);
    expect(fenceLengthFor("`a`")).toBe(3);
    expect(fenceLengthFor("```")).toBe(4);
    expect(fenceLengthFor("a ``` b ````` c")).toBe(6);
  });

  it("中に ``` の行があっても閉じない", () => {
    const out = fencedCode("html", "<pre>\n```\nx\n```\n</pre>");
    expect(out.startsWith("````html\n")).toBe(true);
    expect(out.endsWith("\n````")).toBe(true);
  });

  it("空白だけなら空文字", () => {
    expect(fencedCode("html", "  \n")).toBe("");
  });
});
