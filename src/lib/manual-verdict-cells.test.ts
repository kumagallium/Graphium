// マニュアルの検証の記録の表に色を付ける規則（manual/.vitepress/verdict-cells.ts）
import { createMarkdownRenderer } from "vitepress";
import { beforeAll, describe, expect, it } from "vitest";
import { countClass, scoreClass, verdictCells, verdictClass } from "../../manual/.vitepress/verdict-cells";

// マニュアルと同じ描き手（VitePress）で確かめる
let md: Awaited<ReturnType<typeof createMarkdownRenderer>>;
beforeAll(async () => {
  md = await createMarkdownRenderer(process.cwd(), { config: (m) => void m.use(verdictCells) });
});
const render = (src: string, relativePath: string) => md.render(src, { relativePath });
const table = "| 作業 | A | B |\n|---|---|---|\n| 質問 | ◎ .96 | × .00 |\n| 件数 | 3 / 3 | 2 × 3 |\n";

describe("検証の記録の表の色", () => {
  it("判定の印で始まるマスだけにクラスが付く", () => {
    expect(verdictClass("◎ .96")).toBe("eval-good");
    expect(verdictClass("○")).toBe("eval-ok");
    expect(verdictClass("△ .83")).toBe("eval-partial");
    expect(verdictClass("× .00")).toBe("eval-poor");
    expect(verdictClass("2 × 3")).toBeNull();
    expect(verdictClass("×印")).toBeNull();
  });

  it("件数は、全部・一部・0 件で分ける", () => {
    expect(countClass("3 / 3")).toBe("eval-good");
    expect(countClass("1/3")).toBe("eval-partial");
    expect(countClass("0 / 3")).toBe("eval-poor");
    expect(countClass("3 / 3 件")).toBeNull();
    expect(countClass("4 / 3")).toBeNull();
  });

  it("検証の記録のページでだけ効き、件数は印を付けた表だけ塗る", () => {
    const html = render(table, "ja/evaluations/x.md");
    expect(html).toContain('<td class="eval-good">◎ .96</td>');
    expect(html).toContain('<td class="eval-poor">× .00</td>');
    expect(html).toContain("<td>3 / 3</td>");
    expect(render(table, "ja/lab-notebook.md")).not.toContain("eval-");
  });

  it("印は直後の表にだけ効く", () => {
    const html = render(`<!-- eval-counts -->\n\n${table}\n${table}`, "evaluations/x.md");
    expect(html.match(/<td class="eval-good">3 \/ 3<\/td>/g)).toHaveLength(1);
    expect(render(`<!-- eval-counts -->\n\n## 見出し\n\n${table}`, "evaluations/x.md")).toContain("<td>3 / 3</td>");
  });
  it("数字だけのマスは、印を書いた表だけ点の帯で塗る", () => {
    expect(scoreClass("1.00")).toBe("eval-good");
    expect(scoreClass(".90")).toBe("eval-good");
    expect(scoreClass(".89")).toBe("eval-ok");
    expect(scoreClass(".80")).toBe("eval-ok");
    expect(scoreClass(".79")).toBe("eval-partial");
    expect(scoreClass(".60")).toBe("eval-partial");
    expect(scoreClass(".59")).toBe("eval-poor");
    expect(scoreClass("—")).toBeNull();
    expect(scoreClass("24")).toBeNull();
    expect(scoreClass(".9")).toBeNull();
    const scored = "| 作業 | A | B |\n|---|---|---|\n| 質問（24） | .94 | .38 |\n";
    expect(render(scored, "ja/evaluations/a.md")).not.toContain("eval-");
    const html = render(`<!-- eval-scores -->\n\n${scored}\n${scored}`, "ja/evaluations/a.md");
    expect(html.match(/eval-good/g)).toHaveLength(1);
    expect(html.match(/eval-poor/g)).toHaveLength(1);
  });
});
