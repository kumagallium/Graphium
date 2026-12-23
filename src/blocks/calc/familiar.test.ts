// 見慣れた書き方の読み替え: 今まで読めていた式は変えず、エラーだった書き方だけを通す
import { describe, expect, it } from "vitest";
import { borrowedLines, definedBy } from "./chain";
import { evaluateSource } from "./engine";
import { hasPlusMinus, readFamiliar, toHalfWidth } from "./familiar";
import { formulaLines, type FormulaMath } from "./formula-tex";
import { loadMathJs } from "./mathjs-loader";
import { definitionOfLine } from "./shelf";
import { assignedVariableOf } from "./writeback";

const none = () => false;
const values = async (source: string, unitsFirst = false) =>
  (await evaluateSource(source, { 表: { "質量,1,000": { values: [1, 2], unit: "g" } } } as never, undefined, undefined, undefined, undefined, unitsFirst)).lines;
const last = async (source: string) => {
  const lines = await values(source);
  return lines[lines.length - 1];
};

describe("見慣れた書き方の計算", () => {
  it.each([
    ["厚さ = 1 mm\n厚さ * 2", "2 mm"],
    ["導電率_1 = 2\n1 / 導電率_1", "0.5"],
    ["두께 = 3\n두께 * 2", "6"],
    ["1.5 × 10^-3 g", "1.5 mg"],
    ["1.5 × 10⁻³ g", "1.5 mg"],
    ["5.0 x 10^19", "5e+19"],
    ["2 × 10^(3)", "2000"],
    ["3 × 4", "12"],
    ["6 ÷ 4", "1.5"],
    ["1,000 g", "1000 g"],
    ["(1,234,567 + 1) / 2", "6.17284e+5"],
    ["√2^2", "2"],
    ["√(9 + 16)", "5"],
    ["√abs(-16) + 1", "5"],
    ["2 √√16", "4"],
    ["１２．５ ＋ ２", "14.5"],
    ["5 cm³ − 2 cm³", "3 cm^3"],
    // 分母の科学表記は 1 つの数として読む
    ["6 / 1.5 × 10^2", "0.04"],
    // 前が指数・変数のときは、ふつうの掛け算
    ["2^2 × 10^3", "4000"],
    ["a = 2\n6 / a × 10^2", "300"],
  ])("%s → %s", async (source, expected) => {
    const r = await last(source);
    expect(r.kind).toBe("value");
    const close = expected === "2" || expected === "0.04";
    if (close) expect(Number(r.text)).toBeCloseTo(Number(expected), 9);
    else expect(r.text).toBe(expected);
  });

  it("x を変数にしていれば、x 10^3 の x は変数のまま", async () => {
    expect((await last("x = 2\n5 x 10^3")).text).toBe("10000");
  });

  it("今まで読めていた式は 1 文字も変えない", () => {
    for (const s of ["max(1,000)", 'col("質量×2","1,000") * 2', "a = [1,200, 3]", "k = 5 g / m  # 1,000 × 2", "S^2 * T", "f(x) = x 10"]) {
      expect(readFamiliar(s, none)).toEqual({ text: s, ambiguousComma: false });
    }
  });

  it("文字列（表名・列名）の中は変えない", async () => {
    expect((await last('sum(col("表", "質量,1,000")) × 2')).text).toBe("6 g");
    expect(toHalfWidth('col("表１","列２") ＋ １')).toBe('col("表１","列２") + 1');
  });

  it("数の後ろの単位を先に読む設定でも、日本語の名前の後ろの数は単位の前の数と読まない", async () => {
    expect((await values("g = 3\n試料2 = 5\n試料2 g", true))[2].text).toBe("15");
  });

  it("± は推測せず、書き方を案内する。注釈・表名の中の ± は構わない", async () => {
    expect((await last("12.3 ± 0.4")).text).toContain("±");
    expect((await last("12.3  # ± 0.4")).text).toBe("12.3");
    expect(hasPlusMinus('col("a±b","c")')).toBe(false);
  });

  it("途中で終わった式には印を付け、読めない場所はその文字を示す", async () => {
    expect(await last("(1 +")).toMatchObject({ kind: "error", incomplete: true });
    expect(await last("1 +  # 途中")).toMatchObject({ kind: "error", incomplete: true });
    const wrong = await last("3 ) 4");
    expect(wrong.incomplete).toBeUndefined();
    expect(wrong.text).toContain(") 4");
  });
});

describe("意味を取り違えない", () => {
  it.each([
    ["√4 × 10^-3", 0.002],
    ["√1.6e5", 400],
    ["a = -3\n√a²", 3],
    ["a = 3\na^ 2 × 10^3", 9000],
    ["a = 3\na^+2 × 10^3", 9000],
    ["ρ1 = 2\nρ1 × 10^3", 2000],
    ["f(x) = 5 x 10^2\nf(2)", 1000],
    ["6 / 1.5×10^2", 0.04],
    ["x = 2; 5 x 10^3\nx * 5", 10],
    ["1.5e-2 × 10^3", 15],
    ["√1,000,000", 1000],
    ["√(1,000,000)", 1000],
  ])("%s → %d", async (source, expected) => {
    const r = await last(source);
    expect(r.kind).toBe("value");
    expect(Number(r.text)).toBeCloseTo(expected, 6);
  });

  it("同じ行の中で決めた x は変数のまま", () => {
    expect(readFamiliar("x = 2; 5 x 10^3", none).text).toBe("x = 2; 5 x 10^3");
  });

  it("空白の有無で、10 のべきの読み方は変わらない", async () => {
    expect((await last("6 / 1.5×10^2m")).text).toBe((await last("6 / 1.5×10^2 m")).text);
  });

  it("· でつないだ分母は、つながった全体が分母（空白でつなぐのと同じ）", async () => {
    for (const [dotted, spaced] of [["8.314 J/mol·K", "8.314 J/(mol K)"], ["2 W/m·K", "2 W/(m K)"], ["3 kg/m²·s", "3 kg/(m^2 s)"]]) {
      expect((await last(`${dotted} to ${spaced.replace(/^\S+ /, "")}`)).text).toBe((await last(spaced)).text);
    }
  });

  it.each(["√9 x 10^-2", "～5", "2：5", "10–20", "合計 = sum(1,200, 1,300)", "厚さ = max(1,500)", "a = 1,000 + max(1,500)", "sum(√1,000)", "max(√1,000, 2)", "[√1,000]",
    "1 J/mol·K^0.5", "a = 4\nb = 9\n36/a·b^(1/2)", "1 J/m·s ^2", "a = 2\nb = 3\n360/a·b!", "5 J/2 mol·K", "1 J/kg mol·K", "mean(1,000 × 2)", "round(1,000 ÷ 3)", "[1,000 × 2]", "max(1,500 × 10^3, 2)"])(
    "%s は値を出さない",
    async (source) => {
      expect((await last(source)).kind).toBe("error");
    },
  );

  it("文字列の中の √・×・全角は、式の側に読み替えがあっても変えない", () => {
    for (const s of ['col("表","√t") × 2', 'col("表","√(αhν)") × 2', 'table["表"]["√t × １"] × 2']) {
      expect(readFamiliar(s, none).text).toBe(s.replace(/ × 2$/, " * 2"));
    }
  });

  it("極端な行でも時間を使わない", () => {
    const started = performance.now();
    for (const s of ["√".repeat(20000) + "2", "1,000 " + "(".repeat(30000), "√".repeat(3000) + "2", "1,000" + "(".repeat(3900), ("1" + " ".repeat(30)).repeat(120) + "×", "3 ×" + " ".repeat(3900) + "4", "3 × 1 /" + " ".repeat(3900) + "4", "1·" + "a·".repeat(1900)]) readFamiliar(s, none);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("日本語の名前を、式を読むほかの部分も同じに読む", () => {
  it("定義・引き継ぎ・書き戻し・棚", () => {
    expect(definedBy("厚さ＝１ mm")).toEqual({ name: "厚さ", isFunction: false });
    expect(definedBy("密度（m） = m / 2")).toEqual({ name: "密度", isFunction: true });
    expect(assignedVariableOf("試料１ = 3")).toBe("試料1");
    expect(definitionOfLine("気体定数 = 8.314 J/(mol K)")?.name).toBe("気体定数");
    const above = [{ id: "a", name: "", source: "厚さ = 1 mm\n幅 = 2 mm" }];
    expect(borrowedLines(above, "断面 = 厚さ × 3").map((l) => l.line)).toEqual(["厚さ = 1 mm"]);
  });

  it("空白なしの × ÷ は名前に入らない。全角かっこの要素への代入は棚に置けない", () => {
    const above = [{ id: "a", name: "", source: "厚さ = 1 mm\n幅 = 2 mm\nT = 300" }];
    expect(borrowedLines(above, "厚さ×幅÷T").map((l) => l.line)).toEqual(["厚さ = 1 mm", "幅 = 2 mm", "T = 300"]);
    expect(definedBy("厚さ×2 = 3")).toBeNull();
    expect(definitionOfLine("x［2］ = 3")).toBeNull();
  });

  it("数式の見た目でも名前が出る", async () => {
    const math = (await loadMathJs()) as unknown as FormulaMath;
    const [line] = formulaLines(math, "厚さ_平均 = 1.5 × 10^-7 m");
    expect(line).toMatchObject({ kind: "formula", literal: true });
    expect((line as { tex: string }).tex).toContain("\\text{厚さ}_{\\text{平均}}");
    expect((line as { tex: string }).tex).toContain("1.5\\times10^{-7}");
  });
});
