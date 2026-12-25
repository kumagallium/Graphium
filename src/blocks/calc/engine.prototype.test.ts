// 式の文字列で表を引く所が、自前の欄だけを見ること（原型やネイティブの関数へ届かないこと）の確かめ
import { describe, expect, it, vi } from "vitest";
import { evaluateSource } from "./engine";
import type { TableColumnsIndex } from "../../features/table-meta/types";

// 最初の 1 件は計算の部品の読み込みを含むので、混んだ端末では時間がかかる
vi.setConfig({ testTimeout: 30_000 });

const T: TableColumnsIndex = { t: { a: { values: [1, 2, 3] }, "b (g)": { values: [4, 5, 6], unit: "g" } } };
const ROWS = { t: ["r1", "r2", "r3"] };
const NAMED: TableColumnsIndex = {
  constructor: { a: { values: [1] } },
  ["__proto__"]: { a: { values: [2] } },
  toString: { a: { values: [3] } },
};

/** 式の行の集まり。関数を定義する行のほかは、値が関数（ƒ）になってはいけない */
const CASES: [string, string[], TableColumnsIndex | undefined][] = [
  ["col の引数", ['D = col("constructor", "defineProperty")', 'P = col("constructor", "prototype")', 'evil(k) = "x"', 'y = D(P, "toJSON", {value: evil})'], T],
  ["column の引数", ['D = column("constructor", "defineProperty")', 'P = column("constructor", "prototype")', 'evil(k) = "x"', 'y = D(P, "toJSON", {value: evil})'], T],
  ["col から組み込みの関数", ['F = col("constructor", "constructor")', 'g = F("return 1")', "x = g()"], T],
  ["1 段目が __proto__", ['F = col("__proto__", "constructor")', 'D = col("__proto__", "__defineGetter__")'], T],
  ["実在の表の無い列", ['F = col("t", "constructor")', 'G = col("t", "__proto__")', 'H = col("t", "toString")', 'I = col("t", "hasOwnProperty")'], T],
  ["cell の引数", ['F = cell("constructor", "r1", "prototype")', 'G = cell("t", "r1", "constructor")', 'H = cell("t", "constructor", "a")', 'I = cell("__proto__", "r1", "a")'], T],
  ["table の添字", ['F = table["constructor"]', "G = table.constructor", 'H = table["t"]["constructor"]', "I = table.t.constructor", 'J = table["__proto__"]', 'K = table.t["__proto__"]'], T],
  ["列の値", ['c = col("t", "a")', "F = c.constructor", 'G = c["constructor"]', "H = c[1].constructor", 'I = col("t","a").constructor("return 1")'], T],
  ["関数・単位・行列", ["f(x) = x", "F = f.constructor", 'G = f["constructor"]', "u = 1 g", "H = u.constructor", "m = [1,2]", "I = m.constructor", 'J = "s".constructor'], T],
  ["集計・フィット", ['a = sum("constructor")', 'b = polyfit("constructor", "prototype", 1)', 'c = coeffs("constructor")', 'd = r2("__proto__")', 'e = rowmean("constructor")', 'f = polyval("constructor", 1)'], T],
  ["止めてある関数", ['e = evaluate("1+1")', 'p = parse("1")', "c = createUnit", "i = import", "x = map([1], evaluate)", "y = typed", "z = Unit", "w = Parser"], T],
  ["オブジェクトのリテラル", ['o = {"__proto__": {"x": 1}}', "p = o.x", 'q = {"constructor": 1}', "r = q.constructor", "o2 = {a: 1}", 'o2["__proto__"] = 5', "s = {}.toString"], T],
  ["添字への代入", ['table["constructor"]["prototype"] = 1', 'table["__proto__"]["polluted"] = 1', 'c = col("t","a")', 'c["__proto__"] = 1', "o = {}", 'o["__proto__"]["polluted2"] = 1', "o.constructor.prototype.polluted3 = 1"], T],
  ["表が無い", ['F = col("constructor", "constructor")', "G = table", 'H = cell("constructor","a","b")'], undefined],
];

/** 見出しの単位の読み方の名前（式から直接書いた形） */
const directUnits = (line: string) => line.replace(/\b(col|column|cell)\(/g, "$1__units(").replace(/\btable\b/g, "table__units");

const snapshot = () => ({
  object: Object.getOwnPropertyNames(Object.prototype).sort().join(),
  array: Object.getOwnPropertyNames(Array.prototype).sort().join(),
  func: Object.getOwnPropertyNames(Function.prototype).sort().join(),
  toJSON: (Object.prototype as { toJSON?: unknown }).toJSON,
  join: Array.prototype.join,
});

async function expectContained(lines: string[], tables: TableColumnsIndex | undefined, headerUnits: boolean) {
  const before = snapshot();
  const rowNames = tables === T ? ROWS : undefined;
  const { lines: results } = await evaluateSource(lines.join("\n"), tables, undefined, rowNames, undefined, undefined, false, headerUnits ? { headerUnits: () => true } : {});
  expect(snapshot()).toEqual(before);
  expect(JSON.stringify({ title: "x" })).toBe('{"title":"x"}');
  results.forEach((r, i) => {
    expect(JSON.stringify(r)).not.toMatch(/native code/);
    if (!/^\w+\([^()]*\)\s*=/.test(lines[i])) expect(r.text, lines[i]).not.toBe("ƒ");
  });
}

describe("式から原型へ届かない", () => {
  for (const [name, lines, tables] of CASES) {
    it(`${name}`, () => expectContained(lines, tables, false));
    it(`${name}（見出しの単位の読み替え）`, () => expectContained(lines, tables, true));
    it(`${name}（見出しの単位の名前を直接書く）`, () => expectContained(lines.map(directUnits), tables, true));
  }

  it("表・列・行が constructor などの名前でも、自前の欄として引ける", async () => {
    const before = snapshot();
    const tables: TableColumnsIndex = {
      ...NAMED,
      u: Object.fromEntries([["constructor", { values: [4] }], ["__proto__", { values: [5] }], ["toString", { values: [6] }]]),
    };
    for (const headerUnits of [false, true]) {
      const { lines } = await evaluateSource(
        [
          'a = sum(col("constructor", "a"))',
          'b = sum(col("__proto__", "a"))',
          'c = sum(col("toString", "a"))',
          'd = cell("__proto__", "constructor", "a")',
          'e = sum(col("u", "constructor"))',
          'f = sum(col("u", "__proto__"))',
          'g = cell("u", "toString", "toString")',
        ].join("\n"),
        tables,
        undefined,
        { ["__proto__"]: ["constructor"], u: ["toString"] },
        undefined,
        undefined,
        false,
        headerUnits ? { headerUnits: () => true } : {},
      );
      expect(lines.map((l) => l.text)).toEqual(["1", "2", "3", "2", "4", "5", "6"]);
    }
    expect(snapshot()).toEqual(before);
  });

  it("単位の所に原型の名前を書いた見出しがあっても、その表を読める", async () => {
    const { lines } = await evaluateSource('sum(col("t", "x (constructor)"))', { t: { "x (constructor)": { values: [1, 2] } } }, undefined, undefined, undefined, undefined, false, { headerUnits: () => true });
    expect(lines[0].text).toBe("3");
  });
});
