import { describe, expect, it } from "vitest";
import { displayResult, roundForDisplay, topLevelItems } from "./result-display";

describe("結果欄の表示", () => {
  it("長い配列は先頭 2 個・…・末尾 1 個に縮め、個数を返す", () => {
    expect(displayResult("[0.0024761, 0.0018624, 5.987e-4, 5.9466e-5, 0.0020262, 0.019054]")).toEqual({
      text: "[0.0024761, 0.0018624, …, 0.019054]",
      count: 6,
    });
  });

  it("単位がそろっていれば、単位は最後に 1 回だけ書く", () => {
    expect(displayResult("[6.988 mm^2 / s, 6.841 mm^2 / s, 6.155 mm^2 / s, 5.851 mm^2 / s, 4.369 mm^2 / s]")).toEqual({
      text: "[6.988, 6.841, …, 4.369] mm^2 / s",
      count: 5,
    });
    expect(displayResult("[1.5e-5 V / K, -2e-6 V / K, 3 V / K, 4 V / K, 5 V / K]").text).toBe("[1.5e-5, -2e-6, …, 5] V / K");
  });

  it("単位がそろっていなければ、値ごとに単位を残す", () => {
    expect(displayResult("[1 g, 2 g, 3 kg, 4 g, 5 g]").text).toBe("[1 g, 2 g, …, 5 g]");
    expect(displayResult("[1 g, 2, 3 g, 4 g, 5 g]").text).toBe("[1 g, 2, …, 5 g]");
  });

  it("短い配列・配列でない値はそのまま", () => {
    expect(displayResult("[1, 2, 3, 4]")).toEqual({ text: "[1, 2, 3, 4]" });
    expect(displayResult("3.5595 g")).toEqual({ text: "3.5595 g" });
    expect(displayResult("2次フィット  R²=0.9963")).toEqual({ text: "2次フィット  R²=0.9963" });
  });

  it("行列は行を 1 個と数え、文字列の中のカンマでは分けない", () => {
    expect(topLevelItems("[[1, 2], [3, 4]]")).toEqual(["[1, 2]", "[3, 4]"]);
    expect(topLevelItems('["a, b", "c"]')).toEqual(['"a, b"', '"c"']);
    expect(topLevelItems("[]")).toEqual([]);
    expect(topLevelItems("[1, [2]")).toBeNull();
  });
});

describe("表示の桁", () => {
  it("有効数字が 5 桁より多い数だけ、表示を 5 桁に丸める", () => {
    expect(roundForDisplay("16.030472")).toBe("16.03");
    expect(roundForDisplay("0.0018623898")).toBe("0.0018624");
    expect(roundForDisplay("3.431209e-6 ohm m")).toBe("3.4312e-6 ohm m");
    expect(roundForDisplay("1073.15")).toBe("1073.2");
    expect(roundForDisplay("3.5595 g")).toBe("3.5595 g");
    expect(roundForDisplay("2.9144246e+5")).toBe("2.9144e+5");
  });

  it("単位の指数・名前の中の数字・R² の表記は崩さない", () => {
    expect(roundForDisplay("15.943312 W / (m K^2)")).toBe("15.943 W / (m K^2)");
    expect(roundForDisplay("6.9551234 mm^2 / s")).toBe("6.9551 mm^2 / s");
    expect(roundForDisplay("2次フィット  R²=0.99630089")).toBe("2次フィット  R²=0.9963");
  });

  it("縮めた配列にも桁の丸めがかかる", () => {
    expect(displayResult("[16.030472, 15.693254, 14.11957, 13.422194, 10.022486]").text).toBe("[16.03, 15.693, …, 10.022]");
  });
});
