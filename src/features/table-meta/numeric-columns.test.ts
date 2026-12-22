// @vitest-environment jsdom
// 数値の列の割り出し（右寄せ用）
import { describe, expect, it } from "vitest";
import { alignNumericColumnsInDom, isNumericCell, numericColumnsOfContent, numericColumnsOfGrid } from "./numeric-columns";

describe("isNumericCell", () => {
  it.each(["12", "-0.5", "1,234.5", "36.5℃", "10 g", "1.2 ± 0.1", "1.234(5)", "3.2e-4", "1.2 × 10^5", "<0.01", "85%", "１２", "10 分", "5 W/(m·K)"])(
    "数として読む: %s",
    (s) => expect(isNumericCell(s)).toBe(true),
  );
  it.each(["2026-12-21", "10:30", "3 回目に混ぜる", "2nd", "A-1", "3 cups of flour", "5-10", "1.2.3", ""])(
    "数として読まない: %s",
    (s) => expect(isNumericCell(s)).toBe(false),
  );
});

describe("numericColumnsOfGrid", () => {
  it("空と「値なし」は飛ばし、文字が 1 つでも混ざる列は寄せない", () => {
    expect(
      numericColumnsOfGrid([
        ["試料", "質量", "密度", "備考"],
        ["A", "10 g", "–", "3"],
        ["B", "", "7.1", "割れた"],
        ["C", "2.5 g", "7.3", "4"],
      ]),
    ).toEqual([1, 2]);
  });
  it("数が 1 つだけの列は寄せない", () => {
    expect(numericColumnsOfGrid([["a"], ["1"]])).toEqual([]);
  });
});

describe("numericColumnsOfContent", () => {
  const cell = (text: string, props = {}) => ({ type: "tableCell", props, content: [{ type: "text", text, styles: {} }] });
  const content = (props = {}) => ({
    rows: [{ cells: [cell("x"), cell("n")] }, { cells: [cell("a", props), cell("1")] }, { cells: [cell("b"), cell("2")] }],
  });
  it("tableCell 形式を読む", () => expect(numericColumnsOfContent(content())).toEqual([1]));
  it("結合したセルのある表は寄せない", () => expect(numericColumnsOfContent(content({ rowspan: 2 }))).toEqual([]));
  it("壊れた content は空", () => expect(numericColumnsOfContent(undefined)).toEqual([]));
});

describe("alignNumericColumnsInDom", () => {
  it("見出しごと右に寄せ、利用者が選んだ配置は変えない", () => {
    const box = document.createElement("div");
    box.innerHTML =
      '<table><tr><td>x</td><td>n</td></tr><tr><td>a</td><td>1</td></tr><tr><td>b</td><td data-text-alignment="center">2</td></tr></table>';
    alignNumericColumnsInDom(box.querySelector("table")!);
    expect([...box.querySelectorAll("td")].map((c) => c.style.textAlign)).toEqual(["", "right", "", "right", "", ""]);
  });
});
