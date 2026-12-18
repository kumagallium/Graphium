import { describe, it, expect } from "vitest";
import { calcProvenanceOf, tablesReadBy } from "./provenance";
import { definedBy, trailingComment } from "./chain";

const calc = (id: string, source: string, props: Record<string, unknown> = {}) => ({
  id,
  type: "calc",
  props: { source, results: "", targets: "", name: "", scope: "note", ...props },
  children: [],
});

describe("tablesReadBy", () => {
  it("table[…]・col・column・cell の表の名前を、重複なしで出てきた順に返す", () => {
    const source = [
      'T = col("測定 1", "温度")',
      'k = table["熱拡散率"]["α"] * 2',
      'base = cell("測定 1", "試料 A", "温度")',
      'x = column("配合表", "比率")',
      '# col("注釈の中", "a") は読まない',
    ].join("\n");
    expect(tablesReadBy(source)).toEqual(["測定 1", "熱拡散率", "配合表"]);
  });
});

describe("definedBy", () => {
  it("値の代入と関数の定義を見分ける", () => {
    expect(definedBy("x = 1")).toEqual({ name: "x", isFunction: false });
    expect(definedBy("x[2] = 1")).toEqual({ name: "x", isFunction: false });
    expect(definedBy("f(a) = a * 2")).toEqual({ name: "f", isFunction: true });
    expect(definedBy("x = f(1)")).toEqual({ name: "x", isFunction: false });
    expect(definedBy("1 + 1")).toBeNull();
    expect(definedBy("x == 1")).toBeNull();
  });

  it("行の右の注釈は chain.ts からも読める（table-view と同じもの）", () => {
    expect(trailingComment('k = col("表 #1", "a") # 熱伝導率 (W/mK)')).toBe("熱伝導率 (W/mK)");
  });
});

describe("calcProvenanceOf", () => {
  it("結果は、後の行が使っていない名前付きの値だけ（途中の値・関数は入らない）", () => {
    const [p] = calcProvenanceOf([
      calc("c1", ["sq(v) = v^2", "a = 2", "b = sq(a) # 二乗", "c = b + 1 # 結果"].join("\n")),
    ]);
    expect(p.results).toEqual(["c"]);
    expect(p.values.get("c")?.label).toBe("結果");
    expect(p.values.has("sq")).toBe(false);
  });

  it("同じ名前へ代入し直したら、最後の行を見る（積み上げは結果に 1 つ）", () => {
    const [p] = calcProvenanceOf([calc("c1", ["x = 1", "x = x + 1"].join("\n"))]);
    expect(p.results).toEqual(["x"]);
  });

  it("上の計算ブロックから直接使った値を、作ったブロックごとに拾う（いちばん近いもの）", () => {
    const blocks = [
      calc("c1", ["a = 1", "b = 2"].join("\n")),
      calc("c2", ["a = 10"].join("\n")),
      calc("c3", ["y = a + b", "z = y * 2"].join("\n")),
    ];
    const p3 = calcProvenanceOf(blocks).find((p) => p.blockId === "c3")!;
    expect(p3.borrowed).toEqual([
      { blockId: "c2", name: "a" },
      { blockId: "c1", name: "b" },
    ]);
  });

  it("自分で先に作った名前は借りない。`x = x + 1` の右の x は借りる", () => {
    const blocks = [calc("c1", "x = 1\nk = 5"), calc("c2", ["k = 3", "y = k", "x = x + 1"].join("\n"))];
    const p2 = calcProvenanceOf(blocks).find((p) => p.blockId === "c2")!;
    expect(p2.borrowed).toEqual([{ blockId: "c1", name: "x" }]);
  });

  it("受け渡しに入っていないブロック（scope が空）は借りない・貸さない", () => {
    const blocks = [calc("c1", "a = 1", { scope: "" }), calc("c2", "y = a")];
    expect(calcProvenanceOf(blocks).find((p) => p.blockId === "c2")!.borrowed).toEqual([]);
  });

  it("保存済みの結果を、表示と同じ形に縮めて添える", () => {
    const results = JSON.stringify([
      { kind: "value", text: "1.23456789" },
      { kind: "value", text: "[1, 2, 3, 4, 5, 6]" },
    ]);
    const [p] = calcProvenanceOf([calc("c1", "a = 1.23456789\nb = [1, 2, 3, 4, 5, 6]", { results })]);
    expect(p.values.get("a")?.value).toBe("1.2346");
    expect(p.values.get("b")).toMatchObject({ value: "[1, 2, …, 6]", count: 6 });
  });

  it("式が空のブロックは出さない。カラムの中のブロックも拾う", () => {
    const blocks = [
      calc("empty", "   "),
      { id: "col", type: "columnList", props: {}, children: [{ id: "c", type: "column", props: {}, children: [calc("inner", "a = 1")] }] },
    ];
    expect(calcProvenanceOf(blocks).map((p) => p.blockId)).toEqual(["inner"]);
  });
});
