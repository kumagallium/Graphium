// @vitest-environment jsdom
// 計算の式を数式ブロックとして写す（純ロジック）
import { describe, expect, it, vi } from "vitest";
import { all, create } from "mathjs";
import { formulaLines, type FormulaMath } from "./formula-tex";
import { COPY_MATH_MAX, COPY_MATH_TEX_MAX, mathBlocksOf, mathHtml, mathLatexOf, mathPlainText, writeMathClipboard } from "./copy-as-math";
import { renderMath } from "../../features/math/render-katex";
import { latexToOmml } from "../../features/docx-export/latex-to-omml";
import { CLIP_MARK_MIME, readTrustedClip } from "../../lib/clipboard-trust";

const math = create(all) as unknown as FormulaMath;
const linesOf = (source: string) => formulaLines(math, source);

describe("mathLatexOf", () => {
  it("式 1 行が 1 つ。注釈だけの行・空行は写さない", () => {
    const { latex } = mathLatexOf(linesOf("# 材料\nrho = 5 g/cm^3  # 密度\n\nZT = S^2 * sigma * T / kappa"));
    expect(latex).toHaveLength(2);
    expect(latex[1]).toContain("\\frac");
  });

  it("大きさを決める命令（\\displaystyle）は外す。数式ブロックがいつもその大きさで描く", () => {
    for (const l of mathLatexOf(linesOf("a = 1 / 2")).latex) expect(l).not.toContain("\\displaystyle");
  });

  it("数式の見た目にできない行は、元の文字のまま写す", () => {
    const { latex } = mathLatexOf([{ kind: "formula", raw: "x = 50% of_#", tex: null, literal: false, isFunction: false }]);
    expect(latex).toEqual(["\\text{x = 50\\% of\\_\\#}"]);
  });

  it("`$` という名前の変数は、数式の区切りにならないよう文字で写す", () => {
    const { latex } = mathLatexOf(linesOf("$ = 3"));
    expect(latex).toEqual(["\\text{\\$ = 3}"]);
    expect(renderMath(latex[0], true).error).toBeFalsy();
  });

  it("長すぎる式は写さず、その数を返す（貼るときの描画が固まらないように）", () => {
    const long = `x = ${Array.from({ length: 2000 }, (_, i) => `a${i}`).join(" + ")}`;
    const { latex, skipped } = mathLatexOf(linesOf(`a = 1\n${long}`));
    expect(latex).toEqual(["a=1"]);
    expect(skipped).toBe(1);
    expect(COPY_MATH_TEX_MAX).toBeLessThanOrEqual(4000);
  });

  it("写す式の数には上限がある", () => {
    const source = Array.from({ length: 200 }, (_, i) => `a${i} = ${i}`).join("\n");
    const { latex, skipped } = mathLatexOf(linesOf(source));
    expect(latex).toHaveLength(COPY_MATH_MAX);
    expect(skipped).toBe(200 - COPY_MATH_MAX);
  });

  it("写した TeX は、数式ブロックで描けて、Word の数式にもできる", () => {
    const source = [
      "rho = 5 g/cm^3",
      "ZT = S^2 * sigma * T / kappa",
      "f(x) = sqrt(x) + abs(x)",
      "kappa_L = kappa - L * sigma * T",
      'S_mean = mean(col("測定", "S"))',
    ].join("\n");
    const { latex } = mathLatexOf(linesOf(source));
    expect(latex).toHaveLength(5);
    for (const l of latex) {
      expect(renderMath(l, true).error).toBeFalsy();
      expect(latexToOmml(l, true)).not.toBeNull();
    }
  });
});

describe("クリップボードに置く形", () => {
  it("ブロックは math 型で、TeX を latex に持つ", () => {
    expect(mathBlocksOf(["a", "b"])).toEqual([
      { type: "math", props: { latex: "a" } },
      { type: "math", props: { latex: "b" } },
    ]);
  });

  it("文字は $$ … $$ の並び", () => {
    expect(mathPlainText(["a = 1", "b = 2"])).toBe("$$\na = 1\n$$\n\n$$\nb = 2\n$$");
  });

  it("HTML は属性と文字の両方でエスケープする（式の文字からタグや属性を作らせない）", () => {
    const html = mathHtml(['\\text{"><img src=x onerror=alert(1)>&}']);
    const el = document.createElement("div");
    el.innerHTML = html;
    expect(el.querySelectorAll("img")).toHaveLength(0);
    expect(el.children).toHaveLength(1);
    const div = el.children[0] as HTMLElement;
    expect(div.getAttributeNames().sort()).toEqual(["data-content-type", "data-latex"]);
    expect(div.getAttribute("data-latex")).toBe('\\text{"><img src=x onerror=alert(1)>&}');
  });
});

describe("writeMathClipboard", () => {
  const data = { internal: "<div>internal</div>", html: "<div>html</div>", plain: "$$\na\n$$" };

  it("コピーを起こして、3 つの形を置く。エディタのコピー処理には渡さない", async () => {
    const set = vi.fn();
    const later = vi.fn();
    document.addEventListener("copy", later);
    (document as any).execCommand = vi.fn(() => {
      const e = new Event("copy", { bubbles: true, cancelable: true }) as any;
      e.clipboardData = { setData: set };
      document.body.dispatchEvent(e);
      return true;
    });
    expect(await writeMathClipboard(data)).toBe(true);
    document.removeEventListener("copy", later);
    expect(set.mock.calls.map(([type]) => type)).toEqual(["blocknote/html", CLIP_MARK_MIME, "text/html", "text/plain"]);
    const written: Record<string, string> = Object.fromEntries(set.mock.calls);
    expect(written["text/html"]).toBe(data.html);
    expect(written["text/plain"]).toBe(data.plain);
    // このアプリで作った中身の印（無いと、貼る側で外から来たものになる）。置いたブロックの形に結びつく
    expect(readTrustedClip({ getData: (type: string) => written[type] ?? "" } as any)).toEqual({
      origin: "own",
      html: data.internal,
    });
    expect(later).not.toHaveBeenCalled();
  });

  it("ブロックの形を作れなかったときは、印も付けない", async () => {
    const set = vi.fn();
    (document as any).execCommand = vi.fn(() => {
      const e = new Event("copy", { bubbles: true, cancelable: true }) as any;
      e.clipboardData = { setData: set };
      document.body.dispatchEvent(e);
      return true;
    });
    expect(await writeMathClipboard({ ...data, internal: null })).toBe(true);
    expect(set.mock.calls.map(([type]) => type)).toEqual(["text/html", "text/plain"]);
  });

  it("コピーを起こせない環境では、文字だけを置く。書けなければ false", async () => {
    (document as any).execCommand = vi.fn(() => false);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
    expect(await writeMathClipboard(data)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(data.plain);
    const denied = vi.fn(async () => { throw new Error("denied"); });
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText: denied }, configurable: true });
    expect(await writeMathClipboard(data)).toBe(false);
  });

  it("置く手段が無ければ false", async () => {
    (document as any).execCommand = vi.fn(() => false);
    Object.defineProperty(window.navigator, "clipboard", { value: undefined, configurable: true });
    expect(await writeMathClipboard(data)).toBe(false);
  });
});
