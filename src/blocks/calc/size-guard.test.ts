// 結果が大きくなる式が、値を作る前に止まること。大きさは上限を少し超える値で確かめる
import { describe, expect, it, vi } from "vitest";
import { evaluateSource } from "./engine";
import { loadMathJs } from "./mathjs-loader";
import { CalcSizeError, fitsDisplay } from "./size-guard";

const last = async (source: string, tables?: Parameters<typeof evaluateSource>[1]) => (await evaluateSource(source, tables)).lines.slice(-1)[0];

// 上限の近くの配列を実際に作るので、時間がかかる
vi.setConfig({ testTimeout: 120_000 });

const TOO_BIG = /too many values \(more than 5,000,000\)/;
/** 2300 × 2300 = 529 万 */
const CROSS = "a = ones(2300)\nx = reshape(a, [2300, 1])\ny = reshape(a, [1, 2300])\n";

describe("大きさの守り", () => {
  it.each([
    "a = [0]\na[5000001] = 1",
    "a = [0]\nb = a.resize([5000001])",
    "a = [0]\nb = subset(a, index(5000001), 1)",
    `${CROSS}b = x * y`,
    `${CROSS}b = x + y`,
    `${CROSS}b = x - y`,
    `${CROSS}b = x ./ y`,
    `${CROSS}b = x == y`,
    `${CROSS}b = x and y`,
    `${CROSS}b = x | y`,
    `${CROSS}b = multiply(x, y)`,
    "a = ones(2300)\nm = ones(2, 2)\nb = m[a, a]",
    's = "ab"\ns[5000001] = "a"',
    's = "ab"\nt = subset(s, index(5000001), "a")',
    "a = ones(2500001)\nb = concat(a, a)",
  ])("止まる: %s", async (source) => {
    const result = await last(source);
    expect(result.kind).toBe("error");
    expect(result.text).toMatch(TOO_BIG);
  });

  it("例外は CalcSizeError", async () => {
    const math = await loadMathJs();
    expect(() => math.parse("a = [0]; a[5000001] = 1").evaluate(new Map())).toThrow(CalcSizeError);
  });

  it.each(["repeat(3)", "padStart(9)", "padEnd(9)"])("伸ばすメソッドは呼べない: %s", async (call) => {
    expect((await last(`s = "ab"\nt = s.${call}`)).kind).toBe("error");
  });

  it.each([
    ["a = [1, 2, 3]\na[5] = 9\na", "[1, 2, 3, 0, 9]"],
    ["a = [1, 2]\nb = a.resize([4])", "[1, 2, 0, 0]"],
    ["a = [1, 2; 3, 4]\nmultiply(a, a)", "[[7, 10], [15, 22]]"],
    ["x = [1, 2, 3]\ny = reshape(x, [3, 1]) * reshape(x, [1, 3])\nsum(y)", "36"],
    ["[1, 0] or [0, 0]", "[true, false]"],
    ["5 & 3 | 8", "9"],
    ['s = "ab"\ns[4] = "c"\ns', '"ab c"'],
    ['concat("a", "b")', '"ab"'],
    ["subset([1, 2, 3], index(2))", "2"],
  ])("上限以内は今までどおり: %s", async (source, text) => {
    expect((await last(source)).text).toBe(text);
  });

  it("大きな表の列どうしの計算は通る", async () => {
    const values = Array.from({ length: 230_000 }, () => 2);
    const tables = { t: { a: { values }, b: { values } } };
    expect((await last('c = col("t", "a") * col("t", "b")\nsum(c)', tables)).text).toBe("9.2e+5");
  }, 30_000);

  it("近似をまねた値で、好きな長さの配列は作れない", async () => {
    const fake = "c = {__polyfit: true, normCoeffs: {length: 20}, center: 0, scale: 1}\ncoeffs(c)";
    expect((await last(fake)).kind).toBe("error");
  });
});

describe("大きさの守り: 数え方の抜けやすい所", () => {
  const doubling = (n: number) => ["a1 = [1, 1]", ...Array.from({ length: n }, (_, i) => `a${i + 2} = [a${i + 1}, a${i + 1}]`)].join("\n");

  it.each([
    "a = range(1 m, 5100000 m, 1 m)",
    "a = (1 m):(1 m):(5100000 m)",
    "a = range(1e20, 1e20 + 1000000)",
    "a = zeros(9000000, 0)",
    "a = []\nb = a.resize([6000000, 0])",
    "a = reshape([], [6000000, 0])",
    "f(a, n) = n > 0 ? f([a, a], n - 1) : a\nb = f([1, 1], 22)",
    'x = [1].toArray()\nx.push(1)\nb = map(range(1, 9000), f(v) = x["push"](1, 2, 3, 4, 5, 6, 7, 8, 9, 10))\nc = map(range(1, 600000), f(v) = x.push(1, 2, 3, 4, 5, 6, 7, 8, 9, 10))',
    "a = ones(2500001).toArray()\nb = a.unshift(1)\nc = a.concat(a)",
    "a = ones(2500001).toArray()\nb = a.splice(0, 0, a)",
    "a = pickRandom([1, 2], 6000000)",
    "a = freqz([1], [1], 6000000)",
    "a = ones(1000000)\nb = matrixFromColumns(a, a, a, a, a, a)",
    "a = quantileSeq([1, 2, 3], 6000000)",
    "b = map(range(1, 2500), f(i) = ones(2500))",
    "b = mapSlices(ones(1, 2500), 1, f(x) = ones(2500))",
    "a = ones(1, 2300)\nb = map(a, reshape(a, [2300, 1]), f(x, y) = x + y)",
    "b = matrixFromFunction([2500], f(i) = ones(2500))",
    "a = ones(2500).toArray()\nb = a.map(f(v, i, all) = ones(2500))",
    'a = format(pi, {notation: "fixed", precision: 6000000})',
    'a = print("$x", {x: pi}, 6000000)',
    "a = ones(2300)\nb = compare(reshape(a, [2300, 1]), reshape(a, [1, 2300]))",
    's = "a"\nb = ones(3000).toArray().join(s)\nc = b.replaceAll("1", b)',
    's = "aaaaaaaaaa"\nb = ones(1000000).toArray().join(s)',
  ])("止まる: %s", async (source) => {
    const result = await last(source);
    expect(result.kind).toBe("error");
    expect(result.text).toMatch(TOO_BIG);
  });

  // 500 万を超えるまで倍にするので、負荷があると時間がかかる
  it("止まる: 前の行の配列を 2 つ並べて倍にしていく式", async () => {
    expect((await last(doubling(22))).text).toMatch(TOO_BIG);
  }, 120_000);

  it.each([
    ['s = "a-b"\ns.replace("-", "")', '"ab"'],
    ['s = "a-b-c"\ns.replaceAll("-", "_")', '"a_b_c"'],
    ['s = "1,200"\nnumber(s.replace(",", "")) + 1', "1201"],
    ['s = "a-b"\ns.concat("x")', '"a-bx"'],
    ["x = [1].toArray()\nx.push(2)\nx.unshift(0)\nx", "[0, 1, 2]"],
    ['x = [1, 2, 3].toArray()\nx.join(", ")', '"1, 2, 3"'],
    ["x = [1, 2, 3].toArray()\nx.splice(0, 1)\nx", "[2, 3]"],
    ["map([1, 2, 3], f(x) = x * 2)", "[2, 4, 6]"],
    ["map([1, 2, 3], x * 2)", "[2, 4, 6]"],
    ["map([1, 2], [3, 4], f(x, y) = x + y)", "[4, 6]"],
    ["x = [1, 2].toArray()\nx.map(f(v, i, all) = v + 1)", "[2, 3]"],
    ["sum(mapSlices([1, 2; 3, 4], 1, f(x) = sum(x)))", "10"],
    ["range(1 m, 4 m, 1 m)", "[1 m, 2 m, 3 m, 4 m]"],
    ["a = zeros(2, 0)\nsize(a)", "[2, 0]"],
    ["compare([1, 2], [2, 1])", "[-1, 1]"],
    ['print("$1", [7])', '"7"'],
    ["map([1, 2], format)", '["1", "2"]'],
  ])("上限以内は今までどおり: %s", async (source, text) => {
    expect((await last(source)).text).toBe(text);
  });

  it.each(["a = ones(2, 3000)\nb = ones(3000, 2)\nc = a + b", "a = ones(3000, 2)\nc = multiply(a, a)"])(
    "形の合わない演算は、大きさでなく形のエラーになる: %s",
    async (source) => {
      const result = await last(source);
      expect(result.kind).toBe("error");
      expect(result.text).not.toMatch(TOO_BIG);
    },
  );

  it("大きな表の polyfit が通る", async () => {
    const x = Array.from({ length: 230_000 }, (_, i) => i);
    const result = await last('p = polyfit(col("t", "a"), col("t", "a"), 1)', { t: { a: { values: x } } });
    expect(result.kind).not.toBe("error");
  });
});

describe("長い注記のついたセルの単位", () => {
  const tables = (cell: string) => ({ t: { "長さ (m)": { values: [5], unit: cell } } });
  const run = async (cell: string) =>
    (await evaluateSource('sum(col("t", "長さ (m)")) to mm', tables(cell), undefined, undefined, undefined, undefined, false, { headerUnits: () => true })).lines[0];

  it("注記が長くても、書いてある単位で読む", async () => {
    expect((await run(`mm （${"注".repeat(250)}）`)).text).toBe("5 mm");
  });

  it("合わない単位は、長くてもエラーになる", async () => {
    expect((await run(`kg （${"注".repeat(250)}）`)).kind).toBe("error");
  });
});

describe("大きさの守り: メソッド・代入・表示の抜け道", () => {
  it.each(["anchor(s)", "big()", "blink()", "bold()", "fixed()", "fontcolor(s)", "fontsize(s)", "italics()", "link(s)", "small()", "strike()", "sub()", "sup()", "normalize()"])(
    "一覧に無い文字列のメソッドは呼べない: %s",
    async (call) => {
      const result = await last(`s = "ab"\nt = s.${call}`);
      expect(result.kind).toBe("error");
      expect(result.text).toMatch(/No access to method/);
    },
  );

  it.each([
    "x = [1].toArray()\nx.length = 5000001",
    'x = [1].toArray()\nx["length"] = 5000001',
    'x = [1].toArray()\ny = {a: x}\ny.a.length = "5000001"',
    's = format(ones(2000000))\nx = s.split("")',
    'b = bignumber("1e6000000")\ns = format(b, {notation: "fixed"})',
    'b = bignumber("1e6000000")\ns = b.toFixed()',
    'b = bignumber("1e-6000000")\ns = b.toFixed()',
    'b = bignumber("1e6000000")\ns = b.toBinary()',
    'b = bignumber("1e6000000")\ns = bin(b)',
    'b = bignumber("1e6000000")\ns = print("$x", {x: b}, {notation: "fixed"})',
    "s = fraction(1, 3).toString(6000000)",
    "b = map(range(1, 2500), f(i) = {v: ones(2500)})",
    "b = map(range(1, 4), f(i) = {v: range(1, 2000000)})",
    "f(t, y) = y\nb = solveODE(f, [0, 1], ones(2500), {maxStep: 0.0004, minStep: 0.0004, firstStep: 0.0004})",
    's = ones(500000).toArray().join("")\nb = map(range(1, 100), f(i) = s.toUpperCase())',
    's = ones(500000).toArray().join("")\nb = [s, s, s, s, s, s, s, s, s, s, s, s]',
    's = ones(500000).toArray().join("")\nb = [s, s, s, s, s, s, s, s, s, s, s, s].toString()',
    "f(a, n) = n > 0 ? f({x: a, y: a}, n - 1) : a\nb = f(1, 23)",
    // 同じ配列への参照を並べた値（2300 × 2300）は、表示の文を作る前に断る
    "a = [1].toArray()\na.length = 2300\nb = a.fill(1)\nc = [1].toArray()\nc.length = 2300\nd = c.fill(b)",
    // 近似の結果の形をまねた値も、表示の前に数える
    's = ones(500000).toArray().join("")\np = {"__polyfit": true, "degree": [s, s, s, s, s, s, s, s, s, s, s, s], "r2": 1}',
    // 同じ配列へ続けて足すとき（覚えた量を使う）も、境目は変わらない
    "x = [1].toArray()\ny = ones(1000000).toArray()\nb = map(range(1, 5), f(i) = x.push(y))",
    // ほかのメソッドで中身を変えたあとは、数え直す
    "x = [0].toArray()\nx.push([1])\nbig = ones(2500000).toArray()\nx.fill(big)\nn = x.push([1])",
  ])("止まる: %s", async (source) => {
    const result = await last(source);
    expect(result.kind).toBe("error");
    expect(result.text).toMatch(TOO_BIG);
  });

  it.each([
    ["x = [1, 2, 3].toArray()\nx.length = 2\nx", "[1, 2]"],
    ["o = {length: 1}\no.length = 9000000\no.length", "9e+6"],
    ['s = "a,b"\ns.split(",")', '["a", "b"]'],
    ['s = "Ab"\ns.toUpperCase()', '"AB"'],
    ['b = bignumber("12.5")\nb.toFixed(2)', '"12.50"'],
    ['format(bignumber("1e20"), {notation: "fixed"})', '"100000000000000000000"'],
    ["o = {m: map}\no.m([1, 2], f(x) = x + 1)", "[2, 3]"],
    ["f(t, y) = y\nr = solveODE(f, [0, 1], 1)\nsize(r.y)[1] > 1", "true"],
    ["bin(5)", '"0b101"'],
    ["x = [1].toArray()\ny = ones(1000000).toArray()\nb = map(range(1, 4), f(i) = x.push(y))\nx.length", "5"],
    ["x = [0].toArray()\nx.push([1, 2, 3])\nx.pop()\nx.push(5)\nn = x.push([1])\nx", "[0, 5, [1]]"],
    ["x = [0].toArray()\nx.push([1, 2], [3, 4])\nx.splice(1, 1, [7])\nn = x.push([5])\nx", "[0, [7], [3, 4], [5]]"],
    ["x = [0].toArray()\nx.push([1, 2])\nt = x.toSpliced(0, 0, [9])\nn = x.push([3])\nx", "[0, [1, 2], [3]]"],
    ["x = [0].toArray()\nx.push([1], [2])\nx.length = 1\nx.length = 3\nn = x.push([1])\nx.length", "4"],
    ['s = " a "\ns.trimLeft()', '"a "'],
    ['s = " a "\ns.trimRight()', '" a"'],
    ['s = "ab"\ns.isWellFormed()', "true"],
    ['s = "ab"\ns.toWellFormed()', '"ab"'],
    // ?. で対象にその名前が無いときは、空の値（mathjs のまま）
    ['x = "ab"\ny = x?.foo()', ""],
    ["x = [1].toArray()\ny = x?.foo()", ""],
    ['p = {"__polyfit": true, "degree": 2, "r2": 0.5}', "degree 2 fit  R²=0.5000"],
  ])("上限以内は今までどおり: %s", async (source, text) => {
    expect((await last(source)).text).toBe(text);
  });

  it.each(["range(m, 5 m)", "range(1 m)"])("単位だけ・終わりの無い範囲は、大きさでなく mathjs のエラーになる: %s", async (source) => {
    const result = await last(source);
    expect(result.kind).toBe("error");
    expect(result.text).not.toMatch(TOO_BIG);
  });

  it('?. でも、一覧に無いメソッドがある対象では呼べない', async () => {
    expect((await last('x = "ab"\ny = x?.anchor("a")')).text).toMatch(/No access to method/);
  });

  it("表示前の確認は、いちばん外側の入れ物を除いた数で断る", async () => {
    expect(fitsDisplay(Array(10).fill(0), 10)).toBe(true);
    expect(fitsDisplay(Array(11).fill(0), 10)).toBe(false);
    // 同じ配列への参照は、そのつど数える
    expect(fitsDisplay(Array(10).fill(Array(10).fill(0)), 10)).toBe(false);
    expect(fitsDisplay([[0, 0, 0], [0, 0, 0]], 8)).toBe(true);
    expect(fitsDisplay([[0, 0, 0], [0, 0, 0]], 7)).toBe(false);
    // 行列は、行列とその中の配列を除く。作れる大きさの行列は表示できる
    const math = await loadMathJs();
    expect(fitsDisplay(math.zeros(10), 10)).toBe(true);
    expect(fitsDisplay(math.zeros(11), 10)).toBe(false);
  });

  it("長いエラーの文は切る", async () => {
    const tables = { t: { a: { values: [1] } } };
    const text = (await last('s = ones(3000).toArray().join("")\ncol(s, "a")', tables)).text ?? "";
    expect(text.length).toBeGreaterThan(1000);
    expect(text.length).toBeLessThanOrEqual(2001);
    expect(text.endsWith("…")).toBe(true);
  });

  // 組み立てが呼び出しの段ごとに倍になると、この長さでは終わらない
  it.each([
    [`s = "1,200"\ns${'.replace(",", "")'.repeat(40)}`, '"1200"'],
    [`s = "a"\n${"s.concat(".repeat(40)}s${")".repeat(40)}.split("a").join("")`, '""'],
    // 引数を構文のまま受け取る関数をメソッドにして連ねる形
    [`x = {map: nullish}\ny = x${".map(x, 1)".repeat(60)}\ntypeOf(y)`, '"Object"'],
    // 配列を入れ子で足すくり返し（足すたびに全部を数え直すと、回数の 2 乗になる）
    ["x = [1].toArray()\ny = map(range(1, 60000), f(i) = x.push([i, i]))\nx.length", "60001"],
    ["x = [1].toArray()\ny = map(range(1, 60000), f(i) = x.unshift([i]))\nx.length", "60001"],
    ["x = [1].toArray()\ny = map(range(1, 60000), f(i) = x.splice(0, 0, [i]))\nx.length", "60001"],
  ])("連ねたメソッド呼び出しが短時間で終わる: %s", async (source, text) => {
    expect((await last(source)).text).toBe(text);
  });

  it.each(["a".repeat(80_000) + " + 1", "a".repeat(80_000) + "(1)"])("長い名前のエラーがすぐ返る（%#）", async (source) => {
    const start = performance.now();
    expect((await last(source)).kind).toBe("error");
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

describe("長いセルの単位の読み取り", () => {
  it.each(["(" + "/".repeat(80_000), "m/(" + "/".repeat(80_000), "(" + "/mK".repeat(30_000)])("すぐ返る（%#）", async (tail) => {
    const tables = { t: { "長さ (m)": { values: [5], unit: tail } } };
    const start = performance.now();
    await evaluateSource('sum(col("t", "長さ (m)"))', tables, undefined, undefined, undefined, undefined, false, { headerUnits: () => true });
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});
