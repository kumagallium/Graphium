import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanGeneratedTitle, generateTitle } from "./api";

describe("generateTitle", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("AI が題を返せなければ質問の先頭 25 字。絵文字の途中では切らない", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    expect(await generateTitle("パンの焼き色")).toBe("パンの焼き色");
    expect(await generateTitle(`${"あ".repeat(24)}🍞の焼き色`)).toBe(`${"あ".repeat(24)}…`);
  });
});

describe("cleanGeneratedTitle", () => {
  it("引用符・Markdown 修飾子を外す", () => {
    expect(cleanGeneratedTitle("「バゲットの加水率 70%」")).toBe("バゲットの加水率 70%");
    expect(cleanGeneratedTitle("**Baguette hydration test**")).toBe("Baguette hydration test");
    expect(cleanGeneratedTitle("## 焼成温度の比較")).toBe("焼成温度の比較");
  });

  it("複数行で返ったら最初の空でない行だけを使う", () => {
    expect(cleanGeneratedTitle("\n焼成温度の比較\nこのノートは…")).toBe("焼成温度の比較");
  });

  it("区切り記号以降の付け足しを落とす", () => {
    expect(cleanGeneratedTitle("焼成温度の比較 | 実験ノート")).toBe("焼成温度の比較");
  });
});
