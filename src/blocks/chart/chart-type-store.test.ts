import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHART_TYPES_APP_DATA_KEY,
  CHART_TYPES_LIMIT,
  CHART_TYPES_READ_LIMIT,
  __setChartTypeProviderForTest,
  chartTypesAvailable,
  deleteChartType,
  ensureChartTypesLoaded,
  getCustomChartTypes,
  hasChartType,
  parseChartTypeFile,
  saveChartType,
} from "./chart-type-store";
import { parseChartType, type ChartFigureType } from "./chart-type";
import { BUILTIN_CHART_TYPES } from "./builtin-chart-types";

const make = (id: string, name = id): ChartFigureType =>
  parseChartType({
    format: "graphium-chart-type",
    formatVersion: 1,
    id,
    version: "1.0.0",
    name,
    slots: [],
    config: { chartType: "line" },
    seriesStyle: { lineWidth: "thin" },
  })!;

/** appData を 1 キーだけ持つ偽の保存先 */
function fakeProvider(initial: unknown = null) {
  const state = {
    data: initial as unknown,
    exists: initial !== null && initial !== undefined,
    writes: 0,
    readError: null as Error | null,
    writeError: null as Error | null,
  };
  const provider = {
    readAppData: vi.fn(async () => {
      if (state.readError) throw state.readError;
      return state.data;
    }),
    writeAppData: vi.fn(async (_key: string, data: unknown) => {
      if (state.writeError) throw state.writeError;
      state.writes++;
      state.data = JSON.parse(JSON.stringify(data));
      state.exists = true;
    }),
    // 在るかどうかは読めるかどうかと別に持つ（読み込みの失敗を null で返す保存先の再現用）
    listAppDataKeys: vi.fn(async () => (state.exists ? [CHART_TYPES_APP_DATA_KEY] : [])),
  };
  return { provider, state };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  __setChartTypeProviderForTest(null);
  vi.restoreAllMocks();
});

describe("parseChartTypeFile", () => {
  it("null・壊れた形・知らない版は空", () => {
    for (const raw of [null, undefined, "x", 3, [], {}, { version: 2, types: [] }, { version: 1 }]) {
      expect(parseChartTypeFile(raw)).toEqual([]);
    }
  });

  it("壊れた項目は捨て、同じ id は先のものを残して後ろを捨てる", () => {
    const a = make("a", "first");
    const a2 = make("a", "second");
    const out = parseChartTypeFile({ version: 1, types: [a, { id: "x" }, "bad", null, make("b"), a2] });
    expect(out.map((t) => [t.id, t.name.en])).toEqual([["a", "first"], ["b", "b"]]);
  });

  it("組み込みと同じ id は -copy（重なれば -copy-2…）を付けて読む。key が重ならない", () => {
    const out = parseChartTypeFile({
      version: 1,
      types: [make("xrd-pattern", "mine"), make("xrd-pattern-copy"), make("xrd-pattern", "dup")],
    });
    const ids = out.map((t) => t.id);
    expect(ids).toEqual(["xrd-pattern-copy-2", "xrd-pattern-copy"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => BUILTIN_CHART_TYPES.some((b) => b.id === id))).toBe(false);
  });

  it("先頭 1000 件で打ち切ってから読む", () => {
    const types = Array.from({ length: CHART_TYPES_READ_LIMIT + 5 }, (_, i) => ({ bad: i }));
    types.splice(CHART_TYPES_READ_LIMIT + 1, 0, make("late") as never);
    expect(parseChartTypeFile({ version: 1, types })).toEqual([]);
  });
});

describe("store", () => {
  it("保存先に読み書きが無ければ保存できない", async () => {
    __setChartTypeProviderForTest({});
    expect(chartTypesAvailable()).toBe(false);
    expect(await saveChartType(make("a"))).toBe(false);
  });

  it("保存・上書き・削除が保存先に残る", async () => {
    const { provider, state } = fakeProvider();
    __setChartTypeProviderForTest(provider);
    expect(chartTypesAvailable()).toBe(true);
    await ensureChartTypesLoaded();
    expect(getCustomChartTypes()).toEqual([]);

    expect(await saveChartType(make("a", "one"))).toBe(true);
    expect(await saveChartType(make("b"))).toBe(true);
    expect(hasChartType("a")).toBe(true);
    // 同じ id は上書き（位置は元のまま）
    expect(await saveChartType(make("a", "two"))).toBe(true);
    expect(getCustomChartTypes().map((t) => [t.id, t.name.en])).toEqual([["a", "two"], ["b", "b"]]);
    expect((state.data as { version: number }).version).toBe(1);
    expect(parseChartTypeFile(state.data).map((t) => t.id)).toEqual(["a", "b"]);

    expect(await deleteChartType("a")).toBe(true);
    expect(hasChartType("a")).toBe(false);
    expect(parseChartTypeFile(state.data).map((t) => t.id)).toEqual(["b"]);
  });

  it("ensureChartTypesLoaded は複数回呼んでも 1 回だけ読む", async () => {
    const { provider } = fakeProvider({ version: 1, types: [make("a")] });
    __setChartTypeProviderForTest(provider);
    await Promise.all([ensureChartTypesLoaded(), ensureChartTypesLoaded()]);
    await ensureChartTypesLoaded();
    expect(provider.readAppData).toHaveBeenCalledTimes(1);
    expect(getCustomChartTypes().map((t) => t.id)).toEqual(["a"]);
  });

  it("壊れた項目が混じっていても、読めるものだけ出す", async () => {
    const { provider } = fakeProvider({ version: 1, types: [make("a"), { id: "broken" }] });
    __setChartTypeProviderForTest(provider);
    await ensureChartTypesLoaded();
    expect(getCustomChartTypes().map((t) => t.id)).toEqual(["a"]);
  });

  it("読み込みが例外のときは、空で上書き保存しない", async () => {
    const { provider, state } = fakeProvider({ version: 1, types: [make("a")] });
    state.readError = new Error("io");
    __setChartTypeProviderForTest(provider);
    await ensureChartTypesLoaded();
    expect(await saveChartType(make("b"))).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("在るのに null で返る（I/O の一時失敗）ときは上書きしない", async () => {
    const { provider, state } = fakeProvider({ version: 1, types: [make("a")] });
    state.data = null; // 読めないが、キーは在る
    __setChartTypeProviderForTest(provider);
    expect(await saveChartType(make("b"))).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("知らない版のファイルは上書きしない", async () => {
    const { provider, state } = fakeProvider({ version: 2, types: [] });
    __setChartTypeProviderForTest(provider);
    expect(await saveChartType(make("a"))).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("保存に失敗したら画面側の一覧は変わらない", async () => {
    const { provider, state } = fakeProvider();
    __setChartTypeProviderForTest(provider);
    await ensureChartTypesLoaded();
    state.writeError = new Error("disk");
    expect(await saveChartType(make("a"))).toBe(false);
    expect(getCustomChartTypes()).toEqual([]);
  });

  it("他の端末が保存した型を消さない（書く前に読み直す）", async () => {
    const { provider, state } = fakeProvider({ version: 1, types: [make("a")] });
    __setChartTypeProviderForTest(provider);
    await ensureChartTypesLoaded();
    state.data = { version: 1, types: [make("a"), make("other")] };
    await saveChartType(make("b"));
    expect(parseChartTypeFile(state.data).map((t) => t.id)).toEqual(["a", "other", "b"]);
  });

  it("連続操作は頼んだ順に書かれる", async () => {
    const { provider, state } = fakeProvider();
    __setChartTypeProviderForTest(provider);
    await Promise.all([saveChartType(make("a")), saveChartType(make("b")), deleteChartType("a"), saveChartType(make("c"))]);
    expect(parseChartTypeFile(state.data).map((t) => t.id)).toEqual(["b", "c"]);
  });

  it("まだ記録が無い（null）ときは、最初の 1 件を書ける", async () => {
    const { provider, state } = fakeProvider();
    __setChartTypeProviderForTest(provider);
    expect(await saveChartType(make("a"))).toBe(true);
    expect(state.writes).toBe(1);
  });

  it("上限を超える新規は保存しないが、既存の上書きはできる", async () => {
    const types = Array.from({ length: CHART_TYPES_LIMIT }, (_, i) => make(`t${i}`));
    const { provider } = fakeProvider({ version: 1, types });
    __setChartTypeProviderForTest(provider);
    expect(await saveChartType(make("extra"))).toBe(false);
    expect(await saveChartType(make("t0", "renamed"))).toBe(true);
  });

  it("ファイルが record でない・types が配列でないときは読めない扱いで上書きしない", async () => {
    for (const bad of [[], "x", 3, {}, { version: 1 }, { version: 1, types: {} }, { version: 1, types: "a" }]) {
      const { provider, state } = fakeProvider(bad);
      __setChartTypeProviderForTest(provider);
      expect(await saveChartType(make("a"))).toBe(false);
      expect(state.writes).toBe(0);
    }
  });

  it("組み込みと同じ id では保存しない", async () => {
    const { provider, state } = fakeProvider();
    __setChartTypeProviderForTest(provider);
    expect(await saveChartType(make("xps-spectrum"))).toBe(false);
    expect(state.writes).toBe(0);
  });
});
