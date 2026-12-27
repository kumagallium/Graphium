// 保存済みの「改行＋記法」の題が、本文の組み立てで記法を失っても配る本文に残らないこと

import { describe, it, expect } from "vitest";
import { withholdBlockMentions, type HiddenRefs } from "./trashed-links";

const hiddenWith = (title: string): HiddenRefs => ({
  ref: () => false,
  media: () => false,
  url: () => false,
  mentions: () => ({ excluded: [title], longerVisible: [] }),
});
const paragraph = (text: string) => ({ type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const texts = (blocks: any[]) => blocks.map((b) => b.content.map((c: any) => c.text ?? c.href).join("")).join("\n");

describe("改行を含む題の [[題]]", () => {
  it.each([
    ["太字", "秘密の前半\n**秘密の後半**"],
    ["斜体", "秘密の前半\n*秘密の後半*"],
    ["コード", "秘密の前半\n`秘密の後半`"],
    ["リンク", "秘密の前半\n[秘密の後半](https://a.example/)"],
    ["数式", "秘密の前半\n秘密の $x$ 後半"],
  ])("%s", (_, title) => {
    // 組み立てたあとの姿: 記法の文字が消え、段落が割れる
    const [head, tail] = title.replace(/\]\([^)]*\)/g, "").replace(/[*`$[]/g, "").split("\n");
    const out = texts(withholdBlockMentions([paragraph(`文。[[${head}`), paragraph(`${tail}⟦P:0⟧]] 続き`)], hiddenWith(title), () => ""));
    expect(out).not.toContain("秘密");
    expect(out).toContain("文。");
    expect(out).toContain("続き");
  });

  it("「[[ ]]」で囲まれていない同じ文字は落とさない", () => {
    const blocks = [paragraph("秘密の前半"), paragraph("秘密の後半")];
    expect(texts(withholdBlockMentions(blocks, hiddenWith("秘密の前半\n**秘密の後半**"), () => ""))).toContain("秘密の前半");
  });
});
