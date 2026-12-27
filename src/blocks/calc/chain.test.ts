import { describe, expect, it } from "vitest";
import { borrowedLines, collectCalcSources, namesInLine, sourcesAbove } from "./chain";
import { NAME_PATTERN, toHalfWidth } from "./familiar";

const calc = (id: string, source: string, scope = "note", children: any[] = []) => ({ id, type: "calc", props: { source, scope, name: "" }, children });

describe("collectCalcSources", () => {
  it("受け渡しに参加しているブロックだけを、カラムの中も含めて文書の順に集める", () => {
    const blocks = [
      calc("a", "x = 1"),
      calc("old", "x = 2", ""),
      { id: "c", type: "columnList", children: [{ id: "c1", type: "column", children: [calc("b", "y = x")] }] },
      calc("d", "z = y"),
    ];
    expect(collectCalcSources(blocks).map((s) => s.id)).toEqual(["a", "b", "d"]);
    expect(sourcesAbove(collectCalcSources(blocks), "d")?.map((s) => s.id)).toEqual(["a", "b"]);
    expect(sourcesAbove(collectCalcSources(blocks), "old")).toBeNull();
  });
});

describe("borrowedLines", () => {
  const src = (id: string, source: string) => ({ id, name: "", source });
  const lines = (above: string[], own: string) => borrowedLines(above.map((s, i) => src(`b${i}`, s)), own).map((l) => `${l.blockId}:${l.line}`);

  it("要る行だけを、さかのぼって上から順に返す", () => {
    expect(lines(["R = 8.3\nM = 63\nunused = 1 / 0\nCp = 3 * R / M", "D = 6.5"], "k = Cp * D")).toEqual([
      "b0:R = 8.3", "b0:M = 63", "b0:Cp = 3 * R / M", "b1:D = 6.5",
    ]);
  });
  it("使っていなければ何も借りない", () => {
    expect(lines(["m = 5"], "x = 3 * 2")).toEqual([]);
  });
  it("文字列と注釈の中の名前は数えない", () => {
    expect(lines(["m = 5\nT = 3"], 'x = col("m", "T") # m と T')).toEqual([]);
    expect(lines(["m = 5"], "// m")).toEqual([]);
  });
  it("同じ名前を作る行は、積み上げも含めて全部入れる", () => {
    expect(lines(["x = 1\nx = x + 1", "x = x * 10"], "y = x")).toEqual(["b0:x = 1", "b0:x = x + 1", "b1:x = x * 10"]);
  });
  it("関数の定義と、要素への代入もたどる", () => {
    expect(lines(["a = 2\nf(t) = a * t\nv = [1, 2]\nv[1] = 9"], "y = f(3) + v")).toEqual([
      "b0:a = 2", "b0:f(t) = a * t", "b0:v = [1, 2]", "b0:v[1] = 9",
    ]);
  });
  it("比較（==）は名前を作らない", () => {
    expect(lines(["x == 3"], "y = x")).toEqual([]);
  });
});

describe("namesInLine", () => {
  // 置き換える前の読み方（文字列と、行末までの注釈を空白にしてから名前を拾う）
  const before = (line: string): string[] => {
    if (line.trimStart().startsWith("//")) return [];
    const code = toHalfWidth(line).replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#.*$/g, " ");
    return code.match(new RegExp(NAME_PATTERN, "gu")) ?? [];
  };

  it("文字列と注釈の中の名前は拾わない", () => {
    expect(namesInLine('y = col("T x") * k # kappa')).toEqual(["y", "col", "k"]);
    expect(namesInLine("// x = 1")).toEqual([]);
  });

  it("引用符・注釈・改行の類が混ざっても、置き換える前と同じ名前を拾う", () => {
    const parts = ["a", "b1", "_x", '"', "'", "#", "//", " ", "=", "+", "(", ")", "\\", '\\"', "sin", "１", "ａ", "\n", "\r", "\u2028", "x y", ",", "表", "to"];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20000; i++) {
      const line = Array.from({ length: next(12) }, () => parts[next(parts.length)]).join("");
      expect(namesInLine(line), JSON.stringify(line)).toEqual(before(line));
    }
  });

  it("閉じない引用符が並ぶ長い行でも、すぐ終わる", () => {
    const started = performance.now();
    namesInLine('"\\'.repeat(100_000));
    namesInLine('"a '.repeat(100_000) + "#");
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
