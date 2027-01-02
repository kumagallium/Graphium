// chart-data.ts（チャートブロックのデータ変換純関数）のテスト

import { describe, it, expect } from "vitest";
import {
  parseNumeric,
  parseDateTime,
  detectXAxisKind,
  isNumericColumn,
  buildHistogram,
  buildChartData,
  readTableData,
  rowExtentInRange,
  applyStack,
  unstackValue,
  withUniqueHeaders,
  type ChartDataResult,
  type TableData,
} from "./chart-data";
import { mergeLinkedColumns } from "../data-table/linked";

describe("parseNumeric", () => {
  it("素の数値・小数・負数を読む", () => {
    expect(parseNumeric("6")).toBe(6);
    expect(parseNumeric("36.5")).toBe(36.5);
    expect(parseNumeric("-2")).toBe(-2);
    expect(parseNumeric(" 7 ")).toBe(7);
  });
  it("桁区切り・全角数字・単位付きを読む", () => {
    expect(parseNumeric("1,200")).toBe(1200);
    expect(parseNumeric("６")).toBe(6);
    expect(parseNumeric("36.5℃")).toBe(36.5);
    expect(parseNumeric("6/10")).toBe(6);
    expect(parseNumeric("1013hPa")).toBe(1013);
  });
  it("指数表記を読む（calc の計算列は小さい値を 8e-4 の形で書く）", () => {
    expect(parseNumeric("8e-4")).toBe(0.0008);
    expect(parseNumeric("1.2e+5")).toBe(120000);
    expect(parseNumeric("-3.2E-4")).toBe(-0.00032);
    expect(parseNumeric("1e-6 S/m")).toBe(1e-6);
  });
  it("数字の直後の e が単位の頭なら指数とみなさない", () => {
    expect(parseNumeric("3eV")).toBe(3);
    expect(parseNumeric("5e")).toBe(5);
  });
  it("読めない値・空は null（0 に化けさせない）", () => {
    expect(parseNumeric("")).toBeNull();
    expect(parseNumeric("痛い")).toBeNull();
    expect(parseNumeric("N/A")).toBeNull();
  });
});

describe("parseDateTime", () => {
  it("format-datetime.ts の YYYY-MM-DD HH:MM をローカル時刻として読む", () => {
    const t = parseDateTime("2026-08-11 08:15");
    expect(t).toBe(new Date(2026, 7, 11, 8, 15).getTime());
  });
  it("日付のみも読む", () => {
    const t = parseDateTime("2026-08-11");
    expect(t).toBe(new Date(2026, 7, 11).getTime());
  });
  it("読めない値・空は null", () => {
    expect(parseDateTime("")).toBeNull();
    expect(parseDateTime("あした")).toBeNull();
  });
});

const diary: TableData = {
  headers: ["日時", "痛み", "気圧", "メモ"],
  rows: [
    ["2026-08-09 07:30", "6", "1008", "寝不足"],
    ["2026-08-10 21:00", "3", "1013", ""],
    ["2026-08-11 08:15", "7", "998", "台風"],
    ["2026-08-12 09:00", "", "1005", "欠測の日"],
  ],
};

describe("detectXAxisKind / isNumericColumn", () => {
  it("日時列は time、数値列は value、文字列は category", () => {
    expect(detectXAxisKind(diary.rows.map((r) => r[0]))).toBe("time");
    expect(detectXAxisKind(["1", "2", "3"])).toBe("value");
    expect(detectXAxisKind(["朝", "昼", "夜"])).toBe("category");
  });
  it("数値列判定（空セルは無視、過半で判定）", () => {
    expect(isNumericColumn(diary, "痛み")).toBe(true);
    expect(isNumericColumn(diary, "気圧")).toBe(true);
    expect(isNumericColumn(diary, "メモ")).toBe(false);
    expect(isNumericColumn(diary, "存在しない列")).toBe(false);
  });
});

describe("buildHistogram", () => {
  it("空・同値のエッジケース", () => {
    expect(buildHistogram([])).toEqual({ labels: [], counts: [] });
    expect(buildHistogram([5, 5, 5])).toEqual({ labels: ["5"], counts: [3] });
  });
  it("counts の合計 = 値の個数", () => {
    const values = [1, 2, 2, 3, 5, 6, 6, 7, 8, 10];
    const { labels, counts } = buildHistogram(values);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(values.length);
    expect(labels.length).toBe(counts.length);
  });
});

describe("buildChartData（系列ごとにテーブルを持つ）", () => {
  it("time 軸: 欠測行をスキップし x でソートした [x, y] ペア", () => {
    const result = buildChartData({
      chartType: "line",
      series: [{ table: diary, xColumn: "日時", yColumn: "痛み" }],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("time");
    const points = result.series[0].points as Array<[number, number]>;
    expect(points.length).toBe(3);
    expect(points.map((p) => p[1])).toEqual([6, 3, 7]);
    expect(points[0][0]).toBeLessThan(points[1][0]);
  });

  it("calc の計算列（指数表記を含む）を系列にしても値が桁ずれしない", () => {
    // mathjs の notation:"auto" は |x| < 1e-3 を指数表記で書く。先頭の "8" だけ読むと
    // 最初の点が 8 に化け、折れ線では軸の最大値から落ちる縦線になっていた
    const merged = mergeLinkedColumns(
      { headers: ["T", "S"], rows: [["323", "-20"], ["373", "-25"], ["423", "-31"]] },
      [{ name: "zT", texts: ["8e-4", "0.0012", "0.0018"] }],
    );
    const result = buildChartData({
      chartType: "line",
      series: [{ table: merged!.data, xColumn: "T", yColumn: "zT" }],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.series[0].points).toEqual([
      [323, 0.0008],
      [373, 0.0012],
      [423, 0.0018],
    ]);
  });

  it("複数テーブルを 1 チャートに重ねられる（複数ソースの統合）", () => {
    const other: TableData = {
      headers: ["日時", "睡眠(h)"],
      rows: [
        ["2026-08-09 07:30", "5"],
        ["2026-08-10 21:00", "8"],
      ],
    };
    const result = buildChartData({
      chartType: "line",
      series: [
        { table: diary, xColumn: "日時", yColumn: "痛み" },
        { table: other, xColumn: "日時", yColumn: "睡眠(h)" },
      ],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.series.length).toBe(2);
    expect((result.series[0].points as any[]).length).toBe(3);
    expect((result.series[1].points as any[]).length).toBe(2);
  });

  it("category 軸: 全系列のラベルを出現順にマージし、欠測は null で整列", () => {
    const a: TableData = {
      headers: ["条件", "収率"],
      rows: [
        ["A", "87"],
        ["B", "90"],
      ],
    };
    const b: TableData = {
      headers: ["条件", "純度"],
      rows: [
        ["B", "95"],
        ["C", "99"],
      ],
    };
    const result = buildChartData({
      chartType: "bar",
      series: [
        { table: a, xColumn: "条件", yColumn: "収率" },
        { table: b, xColumn: "条件", yColumn: "純度" },
      ],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("category");
    expect(result.categories).toEqual(["A", "B", "C"]);
    expect(result.series[0].points).toEqual([87, 90, null]);
    expect(result.series[1].points).toEqual([null, 95, 99]);
  });

  it("histogram: 全系列で共通のビンを使い分布を比較できる", () => {
    const result = buildChartData({
      chartType: "histogram",
      series: [
        { table: diary, xColumn: "", yColumn: "痛み" },
        { table: diary, xColumn: "", yColumn: "気圧" },
      ],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    const total0 = (result.series[0].points as number[]).reduce((a, b) => a + b, 0);
    const total1 = (result.series[1].points as number[]).reduce((a, b) => a + b, 0);
    expect(total0).toBe(3); // 痛みが読めた行
    expect(total1).toBe(4); // 気圧が読めた行
    // 共通ビンなのでカテゴリ数は一致する
    expect((result.series[0].points as number[]).length).toBe(result.categories.length);
    expect((result.series[1].points as number[]).length).toBe(result.categories.length);
  });

  it("参照切れの系列は空のまま残る（index 対応を崩さない）", () => {
    const result = buildChartData({
      chartType: "line",
      series: [
        { table: null, xColumn: "日時", yColumn: "痛み" },
        { table: diary, xColumn: "日時", yColumn: "痛み" },
      ],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.series.length).toBe(2);
    expect((result.series[0].points as any[]).length).toBe(0);
    expect((result.series[1].points as any[]).length).toBe(3);
  });

  it("系列なし・全系列空はエラーでなく状態で返す", () => {
    expect(buildChartData({ chartType: "line", series: [] }).kind).toBe("no-series");
    expect(
      buildChartData({
        chartType: "line",
        series: [{ table: null, xColumn: "a", yColumn: "b" }],
      }).kind
    ).toBe("empty");
  });

  it("X 軸種類の明示指定が推定より優先される", () => {
    const result = buildChartData({
      chartType: "line",
      series: [{ table: diary, xColumn: "日時", yColumn: "痛み" }],
      xAxisKind: "category",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("category");
    expect(result.categories.length).toBe(4);
  });

  it("棒グラフでも X 軸種類を明示すれば数値軸になる（範囲指定のため）", () => {
    const result = buildChartData({
      chartType: "bar",
      series: [{ table: diary, xColumn: "気圧", yColumn: "痛み" }],
      xAxisKind: "value",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("value");
    // [x, y] のペアで返る（カテゴリ整列ではない）
    expect(result.series[0].points[0]).toHaveLength(2);
  });

  it("棒グラフの既定も値からの推定に従う（数値の X なら数値軸）", () => {
    const result = buildChartData({
      chartType: "bar",
      series: [{ table: diary, xColumn: "気圧", yColumn: "痛み" }],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("value");
    expect(result.series[0].points[0]).toHaveLength(2);
  });

  it("棒グラフでも文字ラベルの X はカテゴリ軸のまま", () => {
    const table: TableData = {
      headers: ["条件", "収率"],
      rows: [
        ["A", "87"],
        ["B", "90"],
      ],
    };
    const result = buildChartData({
      chartType: "bar",
      series: [{ table, xColumn: "条件", yColumn: "収率" }],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("category");
    expect(result.categories).toEqual(["A", "B"]);
  });

  it("棒グラフの日時 X は既定でカテゴリ軸のまま（1 本 1 レコードで読む）", () => {
    const result = buildChartData({
      chartType: "bar",
      series: [{ table: diary, xColumn: "日時", yColumn: "痛み" }],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("category");
  });

  it("棒グラフでも時間軸を明示すれば時間軸になる", () => {
    const result = buildChartData({
      chartType: "bar",
      series: [{ table: diary, xColumn: "日時", yColumn: "痛み" }],
      xAxisKind: "time",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("time");
  });

  it("棒グラフで数値ラベルを等間隔に並べたいときはカテゴリを明示できる", () => {
    const result = buildChartData({
      chartType: "bar",
      series: [{ table: diary, xColumn: "気圧", yColumn: "痛み" }],
      xAxisKind: "category",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.xAxis).toBe("category");
  });
});

describe("rowExtentInRange", () => {
  const points: Array<[number, number]> = [
    [20, 1],
    [40, 5],
    [55, 2],
    [64, 9],
    [72, 1],
  ];

  it("範囲を絞ると、その中だけで段の上下を測る（段名が枠外へ出ない）", () => {
    expect(rowExtentInRange(points, 20, 60)).toEqual({ min: 1, max: 5 });
  });

  it("範囲の指定が無ければ全点で測る", () => {
    expect(rowExtentInRange(points, null, null)).toEqual({ min: 1, max: 9 });
  });

  it("範囲内に 1 点も無ければ null（名前を出さない）", () => {
    expect(rowExtentInRange(points, 80, 90)).toBeNull();
    expect(rowExtentInRange([], null, null)).toBeNull();
  });
});

describe("readTableData", () => {
  it("旧 inline 配列セルと tableCell 型の両方を読む", () => {
    const legacy = {
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [[{ type: "text", text: "日時", styles: {} }]] },
          { cells: [[{ type: "text", text: "2026-08-09 07:30", styles: {} }]] },
        ],
      },
    };
    expect(readTableData(legacy)).toEqual({
      headers: ["日時"],
      rows: [["2026-08-09 07:30"]],
    });

    const modern = {
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [{ type: "tableCell", content: [{ type: "text", text: "値", styles: {} }], props: {} }] },
          { cells: [{ type: "tableCell", content: [{ type: "text", text: "6", styles: {} }], props: {} }] },
        ],
      },
    };
    expect(readTableData(modern)).toEqual({ headers: ["値"], rows: [["6"]] });
  });

  it("table 以外・空は null", () => {
    expect(readTableData(null)).toBeNull();
    expect(readTableData({ type: "paragraph" })).toBeNull();
    expect(readTableData({ type: "table", content: { rows: [] } })).toBeNull();
  });
});

describe("applyStack", () => {
  // 強度の桁が 10 倍違う 2 パターン（XRD で測定と文献を並べる典型）
  const twoSpectra = (): Extract<ChartDataResult, { kind: "ok" }> => ({
    kind: "ok",
    xAxis: "value",
    categories: [],
    series: [
      { points: [[10, 500], [20, 1000], [30, 250]] },
      { points: [[10, 50], [20, 25], [30, 100]] },
    ],
  });

  it("各段を最大 1 に規格化してから段間隔だけ持ち上げる", () => {
    const out = applyStack(twoSpectra(), {
      normalize: "max",
      gap: 1.2,
      order: "first-bottom",
      perSeries: [undefined, undefined],
    });
    // 段 1 は offset 0 で、最大値 1000 が 1.0 になる
    expect(out.series[0].points).toEqual([[10, 0.5], [20, 1], [30, 0.25]]);
    // 段 2 は offset 1.2 に載る。桁が違っても同じ高さに揃う
    expect(out.series[1].points).toEqual([[10, 1.7], [20, 1.45], [30, 2.2]]);
  });

  it("元の値に戻せるよう offset と scale を残す", () => {
    const out = applyStack(twoSpectra(), {
      normalize: "max",
      gap: 1,
      order: "first-bottom",
      perSeries: [undefined, undefined],
    });
    const s = out.series[1];
    const drawn = (s.points as Array<[number, number]>)[0][1];
    expect((drawn - s.offset!) / s.scale!).toBeCloseTo(50);
  });

  it("first-top では系列 1 が最上段に来る", () => {
    const out = applyStack(twoSpectra(), {
      normalize: "max",
      gap: 1,
      order: "first-top",
      perSeries: [undefined, undefined],
    });
    expect(out.series[0].offset).toBe(1);
    expect(out.series[1].offset).toBe(0);
  });

  it("系列ごとの倍率と段位置の微調整が効く", () => {
    const out = applyStack(twoSpectra(), {
      normalize: "max",
      gap: 1,
      order: "first-bottom",
      perSeries: [{ scale: 2 }, { offsetAdjust: 0.5 }],
    });
    // ×2 したので最大値は 2.0
    expect(out.series[0].points).toEqual([[10, 1], [20, 2], [30, 0.5]]);
    expect(out.series[1].offset).toBe(1.5);
  });

  it("normalize: none は生値のまま積む", () => {
    const out = applyStack(twoSpectra(), {
      normalize: "none",
      gap: 1,
      order: "first-bottom",
      perSeries: [undefined, undefined],
    });
    expect(out.series[0].points).toEqual([[10, 500], [20, 1000], [30, 250]]);
    expect(out.series[1].points).toEqual([[10, 51], [20, 26], [30, 101]]);
  });

  it("最大値が 0 以下・空の系列でも割り算で壊れない", () => {
    const out = applyStack(
      {
        kind: "ok",
        xAxis: "value",
        categories: [],
        series: [{ points: [] }, { points: [[1, 0], [2, -5]] }],
      },
      { normalize: "max", gap: 1, order: "first-bottom", perSeries: [undefined, undefined] }
    );
    expect(out.series[0].points).toEqual([]);
    expect(out.series[0].scale).toBe(1);
    // 規格化できないので生値のまま段だけ上がる
    expect(out.series[1].points).toEqual([[1, 1], [2, -4]]);
  });

  it("カテゴリ軸には何もしない（段のオフセットが目盛りとかみ合わないため）", () => {
    const input: Extract<ChartDataResult, { kind: "ok" }> = {
      kind: "ok",
      xAxis: "category",
      categories: ["A", "B"],
      series: [{ points: [1, 2] }],
    };
    expect(applyStack(input, {
      normalize: "max",
      gap: 1,
      order: "first-bottom",
      perSeries: [undefined],
    })).toBe(input);
  });
});

describe("unstackValue", () => {
  it("規格化 + 段オフセットを打ち消して元の測定値に戻す", () => {
    const stacked = applyStack(
      {
        kind: "ok",
        xAxis: "value",
        categories: [],
        series: [{ points: [[10, 500], [20, 1000]] }, { points: [[10, 30], [20, 90]] }],
      },
      { normalize: "max", gap: 1.2, order: "first-bottom", perSeries: [undefined, { scale: 2 }] }
    );
    const back = (i: number) =>
      (stacked.series[i].points as Array<[number, number]>).map(([, y]) =>
        unstackValue(y, stacked.series[i])
      );
    expect(back(0)).toEqual([500, 1000]);
    expect(back(1)).toEqual([30, 90]);
  });

  it("割り戻しの浮動小数点誤差を丸める", () => {
    expect(unstackValue(1.3, { points: [], offset: 1, scale: 1 / 3 })).toBe(0.9);
  });

  it("未変換の系列・欠けた系列はそのまま返す", () => {
    expect(unstackValue(42, { points: [] })).toBe(42);
    expect(unstackValue(42, undefined)).toBe(42);
  });
});

describe("parseNumeric（素の数値の近道と一般経路が同じ結果）", () => {
  it("素の数値・指数・符号", () => {
    expect(parseNumeric("36.5")).toBe(36.5);
    expect(parseNumeric(" -12 ")).toBe(-12);
    expect(parseNumeric("+3")).toBe(3);
    expect(parseNumeric("8e-4")).toBe(0.0008);
  });
  it("桁区切り・全角・単位つきは一般経路で読む", () => {
    expect(parseNumeric("1,200")).toBe(1200);
    expect(parseNumeric("１２．５")).toBe(12.5);
    expect(parseNumeric("36.5℃")).toBe(36.5);
    expect(parseNumeric("6/10")).toBe(6);
  });
  it("読めない値・空は null", () => {
    expect(parseNumeric("")).toBeNull();
    expect(parseNumeric("abc")).toBeNull();
    expect(parseNumeric("1e999")).toBeNull();
  });
});

describe("parseNumeric: 数の直後に小数点＋数字が続くセル", () => {
  it("2 つの値を 1 セルに書いた・日付・版番号は数として読まない（先頭だけ読まない）", () => {
    expect(parseNumeric("3.9383.933")).toBeNull();
    expect(parseNumeric("2012.9.10")).toBeNull();
    expect(parseNumeric("1.2.3")).toBeNull();
  });
  it("単位付き・分数のような書き方は今までどおり先頭の数を読む", () => {
    expect(parseNumeric("36.5℃")).toBe(36.5);
    expect(parseNumeric("6/10")).toBe(6);
    expect(parseNumeric("5 g")).toBe(5);
    expect(parseNumeric("3.")).toBe(3);
  });
});

describe("buildChartData: 箱ひげの同じ名前の系列", () => {
  const table: TableData = { headers: ["y"], rows: [["1"]] };
  const box = (labels: string[]) =>
    buildChartData({ chartType: "box", series: labels.map((label) => ({ table, xColumn: "y", yColumn: "y", label })) });

  it("番号は空いている中のいちばん小さいもの（手で付けた番号は飛ばす）", () => {
    const result = box(["a", "a (3)", "a", "a", "a"]);
    expect(result.kind === "ok" && result.categories).toEqual(["a", "a (3)", "a (2)", "a (4)", "a (5)"]);
  });

  it("同じ名前が大量に並んでもすぐ返る", () => {
    // 数の無い系列は箱を作らないが、名前の番号は使う
    const noValue: TableData = { headers: ["y"], rows: [["x"]] };
    const series = Array.from({ length: 25_000 }, (_, i) => ({ table: i === 24_999 ? table : noValue, xColumn: "y", yColumn: "y", label: "a" }));
    const t = performance.now();
    const result = buildChartData({ chartType: "box", series });
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(result.kind === "ok" && result.categories).toEqual(["a (25000)"]);
  });
});

describe("buildChartData: 値の数の上限", () => {
  const table = (rows: number, word = false): TableData => ({
    headers: ["x", "y"],
    rows: Array.from({ length: rows }, (_, i) => [word ? `c${i}` : String(i), String(i + 1)]),
  });
  const series = (n: number, t: TableData) => Array.from({ length: n }, () => ({ table: t, xColumn: "x", yColumn: "y" }));

  it("上限ちょうどまでは全部、行の合計が超えたところからの系列は空になる", () => {
    const config = { chartType: "line" as const, series: series(3, table(4)) };
    expect(buildChartData(config, 12)).toEqual(buildChartData(config));
    const over = buildChartData(config, 11);
    expect(over.kind === "ok" && over.series.map((s) => s.points.length)).toEqual([4, 4, 0]);
  });

  it("項目の数は、全系列に並べても上限に収まる数までにする", () => {
    const config = { chartType: "bar" as const, series: series(3, table(4, true)) };
    expect(buildChartData(config, 100, 12)).toEqual(buildChartData(config));
    const over = buildChartData(config, 100, 11);
    expect(over.kind === "ok" && over.categories).toEqual(["c0", "c1", "c2"]);
    expect(over.kind === "ok" && over.series.map((s) => s.points)).toEqual([[1, 2, 3], [1, 2, 3], [1, 2, 3]]);
  });

  it("箱ひげも同じ上限で、系列ごとに名前が違う図が 2 乗に膨らまない", () => {
    const one = table(1);
    const config = {
      chartType: "box" as const,
      series: Array.from({ length: 2_000 }, (_, i) => ({ table: one, xColumn: "x", yColumn: "y", label: `s${i}` })),
    };
    const result = buildChartData(config);
    expect(result.kind === "ok" && result.categories.length).toBe(500);
    expect(result.kind === "ok" && result.series.every((s) => s.points.length === 500)).toBe(true);
  });

  it("列が多い表でも、列の判定が列数の 2 乗にならない", () => {
    const n = 32_000;
    const wide: TableData = { headers: Array.from({ length: n }, (_, i) => `c${i}`), rows: [Array.from({ length: n }, () => "1")] };
    const t = performance.now();
    expect(wide.headers.filter((h) => isNumericColumn(wide, h)).length).toBe(n);
    expect(performance.now() - t).toBeLessThan(3_000);
  });

  it("同じ見出しが 2 つあれば最初の列を読む（前後の空白は無視する）", () => {
    const twice: TableData = { headers: [" a", "a", ""], rows: [["x", "1", "2"]] };
    expect(isNumericColumn(twice, "a")).toBe(false);
    expect(isNumericColumn(twice, "")).toBe(true);
    expect(isNumericColumn(twice, "b")).toBe(false);
  });
});

describe("parseDateTime — 日付らしい形だけ", () => {
  it.each(["-200", "-0.5", "−3", "-1.5e-3", "-200 ℃", "Sample-1", "A-1", "5-10", "1000-2000", "条件 1/5", "run 2:1 mix"])(
    "%s は日付にしない",
    (v) => expect(parseDateTime(v)).toBeNull(),
  );
  it.each([
    "2026/1/5",
    "2026-1-5",
    "2026-01",
    "2026/1/5 9:00",
    "2026-08-14T09:05:00Z",
    "2026-08-14T09:05:00.000+09:00",
    "5-Jan-2026",
    "Jan 5, 2026 10:30",
    "Fri Aug 14 2026 09:05:00 GMT+0900 (日本標準時)",
    "1/5",
    "1/5/2026",
    "1/5/26",
    "1/5 9:00",
    "2026/1/5(月)",
    "2026-01-05 (Mon) 10:00",
    "5-Jan-26",
    "5-Jan",
    "Jan-26",
    "Fri, 02 Jan 2026 10:00:00 EST",
  ])("%s は日付として読む", (v) => expect(parseDateTime(v)).not.toBeNull());
  it("負の値や番号の X は時間軸にならない", () => {
    expect(detectXAxisKind(["-200", "-100", "0"])).toBe("value");
    expect(detectXAxisKind(["Sample-1", "Sample-2"])).toBe("category");
  });
});

describe("カテゴリ軸の同じラベル", () => {
  const t = (rows: string[][]): TableData => ({ headers: ["x", "y", "e"], rows });
  const bar = (tables: TableData[], extra: object = {}) =>
    buildChartData({ chartType: "bar", series: tables.map((table) => ({ table, xColumn: "x", yColumn: "y", ...extra })) });

  it("2 回目以降も、行の順に別の項目になる（読めない y は空の項目）", () => {
    const result = bar([t([["A", "1", "0.1"], ["B", "2", "0.2"], ["A", "3", "0.3"], ["A", "-", ""]])], { errorColumn: "e" });
    expect(result.kind === "ok" && result.categories).toEqual(["A", "B", "A", "A"]);
    expect(result.kind === "ok" && result.series[0].points).toEqual([1, 2, 3, null]);
    expect(result.kind === "ok" && result.series[0].errors).toEqual([0.1, 0.2, 0.3, null]);
  });

  it("別の表は n 回目どうしが対応する", () => {
    const result = bar([t([["A", "1", ""], ["A", "2", ""]]), t([["B", "5", ""], ["A", "6", ""], ["A", "7", ""], ["A", "8", ""]])]);
    expect(result.kind === "ok" && result.categories).toEqual(["A", "A", "B", "A"]);
    expect(result.kind === "ok" && result.series.map((s) => s.points)).toEqual([
      [1, 2, null, null],
      [6, 7, 5, 8],
    ]);
  });
});

describe("同じ見出しの列", () => {
  it("2 つ目以降は番号つきの名前になる（既にある番号は避ける）", () => {
    expect(withUniqueHeaders({ headers: ["T", "k", "T ", "k", "k (2)", ""], rows: [] }).headers).toEqual([
      "T",
      "k",
      "T (2)",
      "k (3)",
      "k (2)",
      "",
    ]);
    const plain: TableData = { headers: ["a", "b"], rows: [] };
    expect(withUniqueHeaders(plain)).toBe(plain);
  });

  it("計算の結果の提案も、番号つきの名前に付け替える", () => {
    const out = withUniqueHeaders({ headers: ["x", "k", "k"], rows: [], suggested: { x: "x", y: ["k", "k"] } });
    expect(out.suggested).toEqual({ x: "x", y: ["k", "k (2)"] });
  });
});
