// 誤差棒の描画データ（error-bars.ts）のテスト

import { describe, expect, it } from "vitest";
import { buildErrorBarData, ERROR_SERIES_ID_PREFIX, errorBarSeries } from "./error-bars";

describe("buildErrorBarData", () => {
  it("点ごとに [x, y, 下端, 上端] を作る", () => {
    expect(
      buildErrorBarData(
        [[1, 10], [2, 20]],
        [1, 2]
      )
    ).toEqual([
      [1, 10, 9, 11],
      [2, 20, 18, 22],
    ]);
  });

  it("数でない・負・有限でない誤差の行は描かない（0 は描く）", () => {
    const out = buildErrorBarData(
      [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]],
      [null, -1, Number.NaN, 0, undefined]
    );
    expect(out).toEqual([[4, 4, 4, 4]]);
  });

  it("値の無い行（カテゴリ軸の欠測）は読み飛ばす", () => {
    expect(buildErrorBarData([[0, 1], null, [2, 3]], [1, 1, 1])).toEqual([
      [0, 1, 0, 2],
      [2, 3, 2, 4],
    ]);
  });

  it("倍率を誤差にも掛ける（オフセット表示の規格化と同じ倍率）", () => {
    expect(buildErrorBarData([[1, 0.5]], [10], { scale: 0.1 })).toEqual([[1, 0.5, -0.5, 1.5]]);
    // 壊れた倍率は 1 として扱う
    expect(buildErrorBarData([[1, 5]], [1], { scale: 0 })).toEqual([[1, 5, 4, 6]]);
  });

  it("端が有限でない側は描かない", () => {
    expect(buildErrorBarData([[1, 1], [2, 1]], [1e308, 1], { scale: 10 })).toEqual([[2, 1, -9, 11]]);
    expect(buildErrorBarData([[1, Number.MAX_VALUE]], [Number.MAX_VALUE])).toEqual([[1, Number.MAX_VALUE, 0, null]]);
  });

  it("対数軸: 下端が 0 以下なら下側だけ描かない。点が 0 以下なら全部描かない", () => {
    expect(buildErrorBarData([[1, 1], [2, 10], [3, 0], [4, -1]], [2, 2, 1, 1], { log: true })).toEqual([
      [1, 1, null, 3],
      [2, 10, 8, 12],
    ]);
  });
});

describe("errorBarSeries", () => {
  it("custom の系列で、凡例・ツールチップの対象外の名前を持つ", () => {
    const s = errorBarSeries({ id: `${ERROR_SERIES_ID_PREFIX}0`, color: "#123456", data: [[1, 1, 0, 2]] });
    expect(s.type).toBe("custom");
    expect(s.id.startsWith(ERROR_SERIES_ID_PREFIX)).toBe(true);
    expect(s.silent).toBe(true);
  });

  it("renderItem は縦線と両端の横線（下端が無いときは上側だけ）を返す", () => {
    const s = errorBarSeries({ id: "errbar:0", color: "red", data: [] });
    const api = (values: number[]) => ({
      value: (i: number) => values[i],
      coord: ([x, y]: number[]) => [x * 10, 100 - y * 10],
    });
    const full: any = s.renderItem(null, api([1, 5, 3, 7]));
    expect(full.type).toBe("group");
    expect(full.children).toHaveLength(4);
    const upperOnly: any = s.renderItem(null, api([1, 5, Number.NaN, 7]));
    expect(upperOnly.children).toHaveLength(2);
  });
});
