import { describe, expect, it } from "vitest";
import { loadMathJs } from "./mathjs-loader";
import { formulaLines, nameTex, type FormulaMath } from "./formula-tex";

const lines = async (source: string, options?: Parameters<typeof formulaLines>[2]) =>
  formulaLines((await loadMathJs()) as unknown as FormulaMath, source, options);
/** 1 行の式の TeX（先頭の \displaystyle を除く） */
const tex = async (source: string, options?: Parameters<typeof formulaLines>[2]) => {
  const all = await lines(source, options);
  const last = all[all.length - 1];
  return last.kind === "formula" ? last.tex?.replace(/^\\displaystyle /, "") ?? null : last.kind;
};

describe("nameTex", () => {
  it("1 文字はそのまま、長い名前は 1 語の斜体、_ の後ろは下付き", () => {
    expect(nameTex("D").trim()).toBe("D");
    expect(nameTex("Cp")).toBe("\\mathit{Cp}");
    expect(nameTex("S_mean").trim()).toBe("S_{\\mathrm{mean}}");
    expect(nameTex("kappa")).toBe("\\kappa");
    expect(nameTex("kappa", false)).toBe("\\mathit{kappa}");
  });
});

describe("formulaLines", () => {
  it("掛け算の後ろの 1 文字の名前が、命令の名前につながらない", async () => {
    expect(await tex("C = D * Cp")).toBe(" C= D\\cdot\\mathit{Cp}");
    expect(await tex("x = 3 * R")).toContain("\\cdot R");
  });

  it("割り算は分数にし、分母の括弧は外す", async () => {
    expect(await tex("y = a / (b + c)")).toBe(" y=\\frac{ a}{ b+ c}");
  });

  it("数のすぐ後ろの単位は、立体で 1 つの量にまとめる", async () => {
    expect(await tex("d = 4.209 g/cm^3")).toBe(" d=4.209\\,\\mathrm{g/cm^{3}}");
    expect(await tex("R = 8.314 J/(mol K)")).toBe(" R=8.314\\,\\mathrm{J/(mol\\,K)}");
    expect(await tex("t = 25 ℃")).toBe(" t=25\\,\\mathrm{{}^{\\circ}C}");
  });

  it("式の終わりに付いた量も、分数に割らずにまとめる", async () => {
    expect(await tex('a = col("LF","α") * 1 mm^2/s')).toBe(" a=\\text{LF}.\\text{α}\\cdot1\\,\\mathrm{mm^{2}/s}");
  });

  it("上で定義した名前は、数の後ろでも変数として書く", async () => {
    expect(await tex("g = 9.8\nw = 2 g")).toBe(" w=2~ g");
  });

  it("表の列は「表.列」の形にする", async () => {
    expect(await tex('x = mean(table["ZEM"]["S"])')).toBe(" x=\\operatorname{mean}{\\left(\\text{ZEM}.\\text{S}\\right)}");
    expect(await tex('x = cell("秤量", "TiO2", "質量")')).toBe(" x=\\text{秤量}.\\text{質量}_{\\text{TiO2}}");
  });

  it("表や列の名前の記号は、TeX の命令として読ませない", async () => {
    expect(await tex('x = col("a_b", "50% {x}")')).toBe(" x=\\text{a\\_b}.\\text{50\\% \\{x\\}}");
  });

  it("関数の定義と呼び出しは、変数と同じ書体で書く", async () => {
    expect(await tex("f(T, rho) = T / rho")).toBe(" f{\\left( T,\\,\\rho\\right)}=\\frac{ T}{\\rho}");
    expect(await tex("f(T) = 2 * T\ny = f(300)")).toBe(" y= f{\\left(300\\right)}");
  });

  it("近似を読む式は、関数の呼び出しの形にする", async () => {
    expect(await tex("k = polyval(fit, T)")).toBe(" k=\\mathit{fit}{\\left( T\\right)}");
  });

  it("指数の書き方の数は、10 のべきにする", async () => {
    expect(await tex("s = 1.2e-4")).toBe(" s=1.2\\times10^{-4}");
  });

  it("掛け算を長くつないだ 1 行でも固まらない", async () => {
    expect(await tex(`y = x${"*k".repeat(195)}`)).not.toBeNull();
    expect(await tex(`y = 2 g${"*m".repeat(195)}`)).not.toBeNull();
  });

  it("根号や絶対値を深く重ねても、すぐに終わる", async () => {
    const nested = (fn: string, depth: number) => `x = ${`${fn}(`.repeat(depth)}1${")".repeat(depth)}`;
    const started = Date.now();
    for (const fn of ["sqrt", "abs", "exp", "log", "floor"]) expect(await tex(nested(fn, 60))).not.toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("式に直接書いた 1 列の値は横に並べ、長い列は途中を省く。行列は縦のまま", async () => {
    expect(await tex("T = [300, 400, 500]")).toBe(" T=\\left[300,\\,400,\\,500\\right]");
    expect(await tex("T = [1, 2, 3, 4, 5, 6, 7, 8]")).toBe(" T=\\left[1,\\,2,\\,3,\\,\\ldots,\\,8\\right]");
    expect(await tex("M = [[1, 2], [3, 4]]")).toContain("bmatrix");
  });

  it("関数の引数や添字の相手になっている列は、長くても途中を省かない（計算に使った値を隠さない）", async () => {
    expect(await tex("t = sum([1, 1, 1, 4321, 1, 1, 1])")).toContain("4321");
    expect(await tex("k = [1, 2, 3, 999, 5, 6, 7][4]")).toContain("999");
  });

  it("数や式に見える列の名前は、表が 1 つでも表の名前を付けたまま見せる", async () => {
    const one = { hideSingleTable: true };
    expect(await tex('y = sum(col("T", "Water (g)")) * 2', one)).not.toContain("\\text{T}");
    expect(await tex('y = sum(col("T", "1000")) * 2', one)).toContain("\\text{T}.\\text{1000}");
    expect(await tex('y = sum(col("T", "2 + 3")) * 10', one)).toContain("\\text{T}.");
  });

  it("とても長い式があっても、ほかの行は数式になり、読む表も数えられる", async () => {
    const long = `a = ${Array(6000).fill("1").join("+")}`;
    const all = await lines(['y = col("T", "Water")', long].join("\n"), { hideSingleTable: true });
    expect(all[0]).toMatchObject({ kind: "formula" });
    expect(all).toHaveLength(2);
  });

  it("式の文字から TeX の命令を差し込めない（数式にせず、元の文字のまま見せる）", async () => {
    // オブジェクトのキー
    expect(await tex('x = {"\\\\href{http://e.test/x}{click}": 1}')).toBeNull();
    expect(await tex('x = {"}+99999\\\\mathbf{": 1}')).toBeNull();
    // 単位の指数に置いた文字列
    for (const source of ['x = 1 g^"\\\\href{http://e}{x}"', 'x = 1 g^"}\\\\rule{99999999em}{99999999em}\\\\mathrm{"', 'x = 3 to g^"}\\\\rule{9em}{9em}\\\\mathrm{"']) {
      const out = await tex(source);
      // 命令としての \href・\rule が出ない（文字として出るときは \textbackslash{}href になる）
      expect(out ?? "").not.toMatch(/\\(href|rule)/);
    }
    // 文字列の中の命令は、文字として出る
    expect(await tex('x = col("\\\\rule{9em}{9em}", "a")')).toContain("\\textbackslash{}rule");
  });

  it("数（と単位）だけの行・関数の定義・注釈・空行を見分ける", async () => {
    const all = await lines(["# 見出し", "", "m = 5 g  # 質量", "n = m * 2", "f(x) = x^2", "x = (1 +"].join("\n"));
    expect(all[0]).toEqual({ kind: "note", text: "見出し" });
    expect(all[1]).toEqual({ kind: "blank" });
    expect(all[2]).toMatchObject({ kind: "formula", raw: "m = 5 g", label: "質量", literal: true, isFunction: false });
    expect(all[3]).toMatchObject({ literal: false, isFunction: false });
    expect(all[4]).toMatchObject({ literal: false, isFunction: true });
    // 読めない式は、元の文字のまま見せられるように null を返す
    expect(all[5]).toMatchObject({ kind: "formula", raw: "x = (1 +", tex: null });
  });
});
