import { describe, expect, it } from "vitest";
import { indexToLetters, referencedSheets, shiftFormula, toRowRelative } from "./formula-refs";

describe("式のセル参照", () => {
  it("同じ行の形に書き直す（下へコピーした式は同じ文字列になる）", () => {
    expect(toRowRelative("O3/((N3/2)^2*PI()*H3)*1000", 3)).toBe("O{r}/((N{r}/2)^2*PI()*H{r})*1000");
    expect(toRowRelative("O7/((N7/2)^2*PI()*H7)*1000", 7)).toBe("O{r}/((N{r}/2)^2*PI()*H{r})*1000");
    expect(toRowRelative("AVERAGE(C3:G3)", 3)).toBe("AVERAGE(C{r}:G{r})");
    expect(toRowRelative("相対密度!H3", 3)).toBe("相対密度!H{r}");
    expect(toRowRelative("'My Sheet'!A4+A3", 4)).toBe("'My Sheet'!A{r}+A{r-1}");
    expect(toRowRelative("B5*$B$1+C$2", 5)).toBe("B{r}*$B$1+C$2");
  });

  it("関数名・文字列・指数は参照として扱わない", () => {
    expect(toRowRelative("LOG10(A3)+ATAN2(B3,1)", 3)).toBe("LOG10(A{r})+ATAN2(B{r},1)");
    expect(toRowRelative('IF(A3="B3",1,2)', 3)).toBe('IF(A{r}="B3",1,2)');
    expect(toRowRelative("6.62607E-34/1.38066E-23*H3", 3)).toBe("6.62607E-34/1.38066E-23*H{r}");
  });

  it("共有式を別のセルへずらす（固定した参照はずらさない）", () => {
    expect(shiftFormula("O3/((N3/2)^2*PI()*H3)*1000", 2, 0)).toBe("O5/((N5/2)^2*PI()*H5)*1000");
    expect(shiftFormula("A3*$B$1+C$2", 1, 1)).toBe("B4*$B$1+D$2");
    expect(shiftFormula("相対密度!A3", 4, 0)).toBe("相対密度!A7");
    expect(shiftFormula("A1", -1, 0)).toBe("#REF!");
  });

  it("読んでいるシート名と、列番号の文字", () => {
    expect(referencedSheets("相対密度!H3*XRD!C3+'My Sheet'!A1+B3")).toEqual(["相対密度", "XRD", "My Sheet"]);
    expect([1, 26, 27, 28].map(indexToLetters)).toEqual(["A", "Z", "AA", "AB"]);
  });
});

describe("長い式でも時間が延びない", () => {
  it("参照にならない文字が長く続く式も、すぐに終わる", () => {
    const long = "あ".repeat(20_000) + "+A1";
    const t0 = Date.now();
    expect(toRowRelative(long, 1).endsWith("+A{r}")).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
