import { describe, expect, it } from "vitest";
import { formatMarkNumber, markValueFromX, placedMark } from "./chart-mark-place";

const num = { categories: null, time: false };
const time = { categories: null, time: true };
const cat = { categories: ["a", "b", "c"], time: false };

describe("目印を置く位置から値を作る", () => {
  it("数値は適度な桁にする", () => {
    expect(formatMarkNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatMarkNumber(123.456789123)).toBe("123.457");
    expect(formatMarkNumber(Number.NaN)).toBeNull();
  });
  it("時間の軸は日時の入力欄と同じ書き方にする", () => {
    const ms = new Date(2026, 11, 1, 9, 5).getTime();
    expect(markValueFromX(ms, time)).toBe("2026-12-01 09:05");
  });
  it("項目の軸は項目名にする", () => {
    expect(markValueFromX({ cat: "b", off: 0.2 }, cat)).toBe("b");
  });
  it("縦の線は x、横の線は y の値を使う", () => {
    expect(placedMark("x-line", { x: 3, y: 9 }, null, num)).toEqual({ kind: "x-line", value: "3" });
    expect(placedMark("y-line", { x: 3, y: 9 }, null, num)).toEqual({ kind: "y-line", value: "9" });
  });
  it("帯は小さい方から並べ、同じ値や終わりが無いときは作らない", () => {
    expect(placedMark("y-band", { x: 0, y: 8 }, { x: 0, y: 2 }, num, 1)).toEqual({
      kind: "y-band",
      value: "2",
      to: "8",
      panelIndex: 1,
    });
    expect(placedMark("x-band", { x: 1, y: 0 }, { x: 1, y: 5 }, num)).toBeNull();
    expect(placedMark("x-band", { x: 1, y: 0 }, null, num)).toBeNull();
  });
  it("項目の軸の帯は並び順で並べる", () => {
    expect(placedMark("x-band", { x: { cat: "c", off: 0 }, y: 0 }, { x: { cat: "a", off: 0 }, y: 0 }, cat)).toEqual({
      kind: "x-band",
      value: "a",
      to: "c",
    });
  });
});

describe("長い項目名・空白付きの項目名", () => {
  it("保存は読み込みと同じ形に整え、描画は実際の項目名に戻す", async () => {
    const { normalizeMarkCategory, categoryForMarkValue } = await import("./chart-mark-place");
    const long = "x".repeat(60);
    const cats = ["  spaced  ", long, "short"];
    expect(normalizeMarkCategory("  spaced  ")).toBe("spaced");
    expect(categoryForMarkValue("spaced", cats)).toBe("  spaced  ");
    expect(categoryForMarkValue(normalizeMarkCategory(long), cats)).toBe(long);
    expect(categoryForMarkValue("short", cats)).toBe("short");
    expect(categoryForMarkValue("none", cats)).toBeNull();
  });
});
