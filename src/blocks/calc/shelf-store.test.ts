import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CALC_DEFINITIONS_APP_DATA_KEY,
  CALC_DEFINITIONS_LIMIT,
  CALC_DEFINITIONS_READ_LIMIT,
  __setCalcShelfProviderForTest,
  calcShelfAvailable,
  deleteCalcDefinition,
  ensureCalcShelfLoaded,
  getCalcDefinitions,
  parseCalcShelfFile,
  saveCalcDefinition,
} from "./shelf-store";
import type { CalcDefinition } from "./shelf";

const def = (name: string, expr = "1"): CalcDefinition => ({
  name,
  kind: "line",
  source: `${name} = ${expr}`,
  addedAt: "2026-01-01T00:00:00.000Z",
});
const put = (name: string, expr = "1") => saveCalcDefinition({ kind: "line", name, source: `${name} = ${expr}` });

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
    listAppDataKeys: vi.fn(async () => (state.exists ? [CALC_DEFINITIONS_APP_DATA_KEY] : [])),
  };
  return { provider, state };
}

const names = (raw: unknown) => parseCalcShelfFile(raw).map((d) => d.name);

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  __setCalcShelfProviderForTest(null);
  vi.restoreAllMocks();
});

describe("parseCalcShelfFile", () => {
  it("null・壊れた形・知らない版は空", () => {
    for (const raw of [null, undefined, "x", 3, [], {}, { version: 2, definitions: [] }, { version: 1 }]) {
      expect(parseCalcShelfFile(raw)).toEqual([]);
    }
  });

  it("壊れた項目は捨て、同じ name は先のものを残して後ろを捨てる", () => {
    const out = parseCalcShelfFile({
      version: 1,
      definitions: [def("a", "1"), { name: "x" }, "bad", null, def("b"), def("a", "2"), { name: "c", kind: "line", source: "d = 1" }],
    });
    expect(out.map((d) => [d.name, d.source])).toEqual([["a", "a = 1"], ["b", "b = 1"]]);
  });

  it("先頭 2000 件で打ち切ってから読む", () => {
    const definitions: unknown[] = Array.from({ length: CALC_DEFINITIONS_READ_LIMIT + 5 }, (_, i) => ({ bad: i }));
    definitions.splice(CALC_DEFINITIONS_READ_LIMIT + 1, 0, def("late"));
    expect(parseCalcShelfFile({ version: 1, definitions })).toEqual([]);
  });
});

describe("store", () => {
  it("appData の無い保存先では available が false で、保存できない", async () => {
    __setCalcShelfProviderForTest({});
    expect(calcShelfAvailable()).toBe(false);
    expect(await put("a")).toBe(false);
  });

  it("保存・置き換え・削除が保存先に残る（新規は先頭・置き換えは位置そのまま）", async () => {
    const { provider, state } = fakeProvider();
    __setCalcShelfProviderForTest(provider);
    expect(calcShelfAvailable()).toBe(true);
    await ensureCalcShelfLoaded();
    expect(getCalcDefinitions()).toEqual([]);

    expect(await put("a", "1")).toBe(true);
    expect(await put("b")).toBe(true);
    expect(await put("c")).toBe(true);
    expect(getCalcDefinitions().map((d) => d.name)).toEqual(["c", "b", "a"]);

    // 同じ name は置き換え（位置は元のまま）
    expect(await put("b", "2")).toBe(true);
    expect(getCalcDefinitions().map((d) => [d.name, d.source])).toEqual([["c", "c = 1"], ["b", "b = 2"], ["a", "a = 1"]]);
    expect((state.data as { version: number }).version).toBe(1);
    expect(names(state.data)).toEqual(["c", "b", "a"]);

    expect(await deleteCalcDefinition("b")).toBe(true);
    expect(names(state.data)).toEqual(["c", "a"]);
  });

  it("置き換えると addedAt が今の時刻になる", async () => {
    const { provider, state } = fakeProvider({ version: 1, definitions: [def("a")] });
    __setCalcShelfProviderForTest(provider);
    expect(await put("a", "5")).toBe(true);
    const at = parseCalcShelfFile(state.data)[0].addedAt;
    expect(at).not.toBe("2026-01-01T00:00:00.000Z");
    expect(Number.isNaN(Date.parse(at))).toBe(false);
  });

  it("計算ブロックまるごとを置ける。同じ名前の 1 行は置き換わる", async () => {
    const { provider, state } = fakeProvider();
    __setCalcShelfProviderForTest(provider);
    expect(await put("a")).toBe(true);
    expect(await saveCalcDefinition({ kind: "block", name: "a", source: "x = 1\ny = x * 2\n" })).toBe(true);
    expect(getCalcDefinitions()).toHaveLength(1);
    expect(getCalcDefinitions()[0]).toMatchObject({ kind: "block", name: "a", source: "x = 1\ny = x * 2" });
    expect(state.writes).toBe(2);
  });

  it("置く・外すとき、この版が読めない項目・知らない欄・上限を超えた分を消さない", async () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ kind: "line", name: `v${i}`, source: `v${i} = ${i}`, addedAt: "", tags: ["x"] }));
    const future = { kind: "table", name: "T", source: "…", addedAt: "" };
    const { provider, state } = fakeProvider({ version: 1, definitions: [future, ...many], note: "keep" });
    __setCalcShelfProviderForTest(provider);
    expect(await put("v0", "99")).toBe(true);
    expect(await deleteCalcDefinition("v1")).toBe(true);
    const file = state.data as { note: string; definitions: Record<string, unknown>[] };
    expect(file.note).toBe("keep");
    expect(file.definitions).toHaveLength(400);
    expect(file.definitions[0]).toEqual(future);
    expect(file.definitions.find((d) => d.name === "v0")).toMatchObject({ source: "v0 = 99" });
    expect(file.definitions.find((d) => d.name === "v399")).toMatchObject({ source: "v399 = 399", tags: ["x"] });
    expect(file.definitions.some((d) => d.name === "v1")).toBe(false);
  });

  it("置けない行・名前が合わない行は保存しない", async () => {
    const { provider, state } = fakeProvider();
    __setCalcShelfProviderForTest(provider);
    expect(await saveCalcDefinition({ name: "a", kind: "line", source: "1 + 2" })).toBe(false);
    expect(await saveCalcDefinition({ name: "a", kind: "line", source: "a = 1\nb = 2" })).toBe(false);
    expect(await saveCalcDefinition({ name: "", kind: "block", source: "a = 1\nb = 2" })).toBe(false);
    expect(await saveCalcDefinition({ name: "配合", kind: "block", source: "a = 1" })).toBe(false);
    expect(await saveCalcDefinition({ name: "b", kind: "line", source: "a = 1" })).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("ensureCalcShelfLoaded は複数回呼んでも 1 回だけ読む", async () => {
    const { provider } = fakeProvider({ version: 1, definitions: [def("a")] });
    __setCalcShelfProviderForTest(provider);
    await Promise.all([ensureCalcShelfLoaded(), ensureCalcShelfLoaded()]);
    await ensureCalcShelfLoaded();
    expect(provider.readAppData).toHaveBeenCalledTimes(1);
    expect(getCalcDefinitions().map((d) => d.name)).toEqual(["a"]);
  });

  it("壊れた項目が混じっていても、読めるものだけ出す", async () => {
    const { provider } = fakeProvider({ version: 1, definitions: [def("a"), { name: "broken" }] });
    __setCalcShelfProviderForTest(provider);
    await ensureCalcShelfLoaded();
    expect(getCalcDefinitions().map((d) => d.name)).toEqual(["a"]);
  });

  it("読み込みが例外のときは、空で上書き保存しない", async () => {
    const { provider, state } = fakeProvider({ version: 1, definitions: [def("a")] });
    state.readError = new Error("io");
    __setCalcShelfProviderForTest(provider);
    await ensureCalcShelfLoaded();
    expect(await put("b")).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("在るのに null で返る（I/O の一時失敗）ときは上書きしない", async () => {
    const { provider, state } = fakeProvider({ version: 1, definitions: [def("a")] });
    state.data = null; // 読めないが、キーは在る
    __setCalcShelfProviderForTest(provider);
    expect(await put("b")).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("知らない版のファイルは上書きしない", async () => {
    const { provider, state } = fakeProvider({ version: 2, definitions: [] });
    __setCalcShelfProviderForTest(provider);
    expect(await put("a")).toBe(false);
    expect(state.writes).toBe(0);
  });

  it("保存に失敗したら画面側の一覧は変わらない", async () => {
    const { provider, state } = fakeProvider();
    __setCalcShelfProviderForTest(provider);
    await ensureCalcShelfLoaded();
    state.writeError = new Error("disk");
    expect(await put("a")).toBe(false);
    expect(getCalcDefinitions()).toEqual([]);
  });

  it("他の端末が置いた定義を消さない（書く前に読み直す）", async () => {
    const { provider, state } = fakeProvider({ version: 1, definitions: [def("a")] });
    __setCalcShelfProviderForTest(provider);
    await ensureCalcShelfLoaded();
    state.data = { version: 1, definitions: [def("a"), def("other")] };
    await put("b");
    expect(names(state.data)).toEqual(["b", "a", "other"]);
  });

  it("連続操作は頼んだ順に書かれる", async () => {
    const { provider, state } = fakeProvider();
    __setCalcShelfProviderForTest(provider);
    await Promise.all([put("a"), put("b"), deleteCalcDefinition("a"), put("c")]);
    expect(names(state.data)).toEqual(["c", "b"]);
  });

  it("まだ記録が無い（null）ときは、最初の 1 件を書ける", async () => {
    const { provider, state } = fakeProvider();
    __setCalcShelfProviderForTest(provider);
    expect(await put("a")).toBe(true);
    expect(state.writes).toBe(1);
  });

  it("上限を超える新規は保存しないが、既存の置き換えはできる", async () => {
    const definitions = Array.from({ length: CALC_DEFINITIONS_LIMIT }, (_, i) => def(`t${i}`));
    const { provider } = fakeProvider({ version: 1, definitions });
    __setCalcShelfProviderForTest(provider);
    expect(await put("extra")).toBe(false);
    expect(await put("t0", "2")).toBe(true);
  });

  it("無い名前の削除は何もせず true", async () => {
    const { provider, state } = fakeProvider({ version: 1, definitions: [def("a")] });
    __setCalcShelfProviderForTest(provider);
    expect(await deleteCalcDefinition("zzz")).toBe(true);
    expect(names(state.data)).toEqual(["a"]);
  });

  it("ファイルが record でない・definitions が配列でないときは読めない扱いで上書きしない", async () => {
    for (const bad of [[], "x", 3, {}, { version: 1 }, { version: 1, definitions: {} }, { version: 1, definitions: "a" }]) {
      const { provider, state } = fakeProvider(bad);
      __setCalcShelfProviderForTest(provider);
      expect(await put("a")).toBe(false);
      expect(state.writes).toBe(0);
    }
  });
});
