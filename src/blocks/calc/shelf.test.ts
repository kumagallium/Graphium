import { describe, expect, it } from "vitest";
import {
  applyDefinitionSuggestion,
  computeDefinitionSuggestion,
  definedNames,
  definitionLabel,
  definitionOfBlock,
  definitionOfLine,
  filterDefinitions,
  formulaCount,
  isFunctionDefinition,
  normalizeDefinition,
  parseCalcDefinition,
  placeableBlock,
  placeableLines,
  placeDefinition,
  type CalcDefinition,
} from "./shelf";

const def = (line: string): CalcDefinition => {
  const d = definitionOfLine(line)!;
  return { ...d, addedAt: "" };
};

describe("definitionOfLine", () => {
  it("定数・関数定義・注釈つきは置ける", () => {
    expect(definitionOfLine("R = 8.314")).toEqual({ name: "R", kind: "line", source: "R = 8.314" });
    expect(definitionOfLine("  f(x) = x^2  ")).toEqual({ name: "f", kind: "line", source: "f(x) = x^2" });
    expect(definitionOfLine("R = 8.314 J/(mol K)  # 気体定数")?.name).toBe("R");
  });

  it("式だけの行・要素への代入・コメント行・改行入り・空は置けない", () => {
    for (const line of ["1 + 2", "x[2] = 1", "// 注釈", "a = 1\nb = 2", "a = 1\r", "", "   "]) {
      expect(definitionOfLine(line)).toBeNull();
    }
  });

  it("表を読む式も置ける（写した先に同じ名前の表が要る）", () => {
    expect(definitionOfLine('a = col("表","列")')).toEqual({ kind: "line", name: "a", source: 'a = col("表","列")' });
  });

  it("401 文字は置けず、400 文字は置ける", () => {
    const base = "a = ";
    expect(definitionOfLine(base + "1".repeat(401 - base.length))).toBeNull();
    expect(definitionOfLine(base + "1".repeat(400 - base.length))).not.toBeNull();
  });

  it("文字列や注釈の中に col( があるだけなら置ける", () => {
    expect(definitionOfLine('note = "col(x)"')?.name).toBe("note");
    expect(definitionOfLine("a = 1  # col(x) を使わない")?.name).toBe("a");
  });
});

describe("parseCalcDefinition", () => {
  it("正しい 1 件を読む（addedAt は 40 文字まで・無ければ空）", () => {
    expect(parseCalcDefinition({ name: "R", kind: "line", source: " R = 8.314 ", addedAt: "2026-01-01" })).toEqual({
      name: "R",
      kind: "line",
      source: "R = 8.314",
      addedAt: "2026-01-01",
    });
    expect(parseCalcDefinition({ name: "R", kind: "line", source: "R = 1" })?.addedAt).toBe("");
    expect(parseCalcDefinition({ name: "R", kind: "line", source: "R = 1", addedAt: "x".repeat(60) })?.addedAt).toHaveLength(40);
  });

  it("形が違う・名前と式が合わない・置けない行は null", () => {
    for (const raw of [null, "x", [], 3, {}, { name: "R" }, { name: 1, kind: "line", source: "R = 1" }, { name: "S", kind: "line", source: "R = 1" }, { name: "x", kind: "line", source: "1 + 1" }]) {
      expect(parseCalcDefinition(raw)).toBeNull();
    }
  });
});

describe("definitionLabel / isFunctionDefinition", () => {
  it("説明は行の右の注釈、無ければ空", () => {
    expect(definitionLabel({ kind: "line", source: "R = 8.314  # 気体定数" })).toBe("気体定数");
    expect(definitionLabel({ kind: "line", source: "R = 8.314" })).toBe("");
  });

  it("関数の定義かどうか", () => {
    expect(isFunctionDefinition({ kind: "line", source: "f(x) = x" })).toBe(true);
    expect(isFunctionDefinition({ kind: "line", source: "R = 8" })).toBe(false);
  });
});

describe("placeableLines", () => {
  it("棚に無ければ new・同じ式なら same（空白の違いは無視）・違えば differs", () => {
    const shelf = [def("a = 1"), def("b = 2")];
    const out = placeableLines("a = 1\nb  =  2\nc = 3\nd = 4", shelf.concat(def("d = 5")));
    expect(out.map((l) => [l.name, l.state])).toEqual([
      ["a", "same"],
      ["b", "same"],
      ["c", "new"],
      ["d", "differs"],
    ]);
    expect(placeableLines("b = 3", shelf)[0].state).toBe("differs");
  });

  it("置けない行は含めず、同じ名前は最後の行だけ", () => {
    const out = placeableLines("a = 1\n1 + 2\nx[1] = 3\na = 2", []);
    expect(out).toEqual([{ name: "a", kind: "line", source: "a = 2", state: "new" }]);
  });
});

describe("filterDefinitions", () => {
  const shelf = [def("R = 8.314  # 気体定数"), def("kB = 1.38e-23"), def("f(x) = x^2")];
  it("空の語なら全部", () => {
    expect(filterDefinitions(shelf, "  ")).toEqual(shelf);
  });
  it("空白区切りの語がすべて含まれるものに絞る（大文字小文字・全角を区別しない）", () => {
    expect(filterDefinitions(shelf, "気体").map((d) => d.name)).toEqual(["R"]);
    expect(filterDefinitions(shelf, "ＫＢ 1.38").map((d) => d.name)).toEqual(["kB"]);
    expect(filterDefinitions(shelf, "r 気体 zzz")).toEqual([]);
  });
});

describe("definedNames", () => {
  it("作っている名前（関数も）を集める", () => {
    expect([...definedNames("a = 1\nf(x) = x\n1 + 2\nb = a")].sort()).toEqual(["a", "b", "f"]);
  });
});

describe("placeDefinition", () => {
  it("カーソルの行が空ならそこへ置き換える", () => {
    const r = placeDefinition("a = 1\n\nb = 2", 6, "R = 8");
    expect(r.text).toBe("a = 1\nR = 8\nb = 2");
    expect(r.caret).toBe(6 + 5);
  });

  it("空白だけの行も空とみなす", () => {
    expect(placeDefinition("  ", 1, "R = 8").text).toBe("R = 8");
  });

  it("空でなければその行の上へ差し込む", () => {
    const r = placeDefinition("a = 1\nb = 2", 8, "R = 8");
    expect(r.text).toBe("a = 1\nR = 8\nb = 2");
    expect(r.caret).toBe(8 + 5 + 1);
  });

  it("カーソルが範囲外でも壊れない", () => {
    expect(placeDefinition("a = 1", 99, "R = 8").text).toBe("R = 8\na = 1");
    expect(placeDefinition("", 0, "R = 8")).toEqual({ text: "R = 8", caret: 5 });
  });
});

describe("computeDefinitionSuggestion", () => {
  const shelf = [def("kappa = 1"), def("kB = 2"), def("R = 3")];
  const none: ReadonlySet<string> = new Set();

  it("前方一致する棚の名前を返す", () => {
    expect(computeDefinitionSuggestion("x = k", 5, shelf, none)).toEqual({ replaceFrom: 4, names: ["kappa", "kB"] });
    expect(computeDefinitionSuggestion("x = ka", 6, shelf, none)?.names).toEqual(["kappa"]);
  });

  it("棚が空・一致なし・名前の打ちかけでないときは null", () => {
    expect(computeDefinitionSuggestion("k", 1, [], none)).toBeNull();
    expect(computeDefinitionSuggestion("x = z", 5, shelf, none)).toBeNull();
    expect(computeDefinitionSuggestion("x = ", 4, shelf, none)).toBeNull();
  });

  it("既に作っている名前は出さない", () => {
    expect(computeDefinitionSuggestion("k", 1, shelf, new Set(["kappa"]))?.names).toEqual(["kB"]);
  });

  it("数の直後（単位）・文字列の中・# の後ろ・to の後ろでは出さない", () => {
    expect(computeDefinitionSuggestion("x = 3k", 6, shelf, none)).toBeNull();
    expect(computeDefinitionSuggestion("x = 3 k", 7, shelf, none)).toBeNull();
    expect(computeDefinitionSuggestion('x = "k', 6, shelf, none)).toBeNull();
    expect(computeDefinitionSuggestion("x = 1  # k", 10, shelf, none)).toBeNull();
    expect(computeDefinitionSuggestion("x = 5 m to k", 12, shelf, none)).toBeNull();
  });

  it("前の行の文字列や注釈には影響されない", () => {
    expect(computeDefinitionSuggestion('a = "x\nk', 8, shelf, none)?.names).toContain("kB");
  });

  it("関数の一覧と同じ名前は出さない", () => {
    expect(computeDefinitionSuggestion("s", 1, [def("sum = 1"), def("s1 = 2")], none)?.names).toEqual(["s1"]);
  });
});

describe("applyDefinitionSuggestion", () => {
  it("名前だけの行は定義の行に置き換え、次の行へ進む", () => {
    const d = def("R = 8.314");
    const r = applyDefinitionSuggestion("a = 1\nR", 7, 6, d);
    expect(r.text).toBe("a = 1\nR = 8.314\n");
    expect(r.caret).toBe(6 + 9 + 1);
    const mid = applyDefinitionSuggestion("R\nb = 2", 1, 0, d);
    expect(mid.text).toBe("R = 8.314\nb = 2");
  });

  it("式の途中なら名前を補い、定義を行の上へ写す", () => {
    const d = def("R = 8.314");
    const r = applyDefinitionSuggestion("x = R", 5, 4, d);
    expect(r.text).toBe("R = 8.314\nx = R");
    expect(r.caret).toBe(4 + 1 + 9 + 1);
  });

  it("関数定義なら `名前(` を入れる", () => {
    const d = def("f(x) = x^2");
    const r = applyDefinitionSuggestion("y = f", 5, 4, d);
    expect(r.text).toBe("f(x) = x^2\ny = f(");
    expect(r.caret).toBe(r.text.length);
  });
});

describe("計算ブロックまるごと", () => {
  const SOURCE = "# 生地の配合\nflour = 500 g\nwater = flour * 0.68\n\n";

  it("名前と 2 行以上の式があれば置ける。前後の空の行は落とす", () => {
    expect(definitionOfBlock(" 配合 ", SOURCE)).toEqual({ kind: "block", name: "配合", source: "# 生地の配合\nflour = 500 g\nwater = flour * 0.68" });
  });

  it("名前が無い・式が 1 行・長すぎるものは置けない", () => {
    expect(definitionOfBlock("", SOURCE)).toBeNull();
    expect(definitionOfBlock("配合", "flour = 500 g\n")).toBeNull();
    expect(definitionOfBlock("配合", Array.from({ length: 81 }, (_, i) => `a${i} = ${i}`).join("\n"))).toBeNull();
    expect(definitionOfBlock("x".repeat(81), SOURCE)).toBeNull();
  });

  it("保存してあったものを読める。種類の無いもの・名前の合わないものは捨てる", () => {
    const saved = { kind: "block", name: "配合", source: "flour = 500 g\nwater = flour * 0.68", addedAt: "2026-12-22T00:00:00.000Z" };
    expect(parseCalcDefinition(saved)).toEqual(saved);
    expect(parseCalcDefinition({ ...saved, kind: undefined })).toBeNull();
    expect(parseCalcDefinition({ ...saved, name: " 配合" })).toBeNull();
    expect(normalizeDefinition({ kind: "line", name: "配合", source: saved.source })).toBeNull();
  });

  it("説明は先頭の注釈の行、式の数は注釈と空の行を除いて数える", () => {
    const block = definitionOfBlock("配合", SOURCE)!;
    expect(definitionLabel(block)).toBe("生地の配合");
    expect(formulaCount(block)).toBe(2);
  });

  it("棚との関係: 名前が無ければ unnamed、1 行なら null、同じ中身なら same", () => {
    expect(placeableBlock("", SOURCE, [])).toBe("unnamed");
    expect(placeableBlock("配合", "flour = 500 g", [])).toBeNull();
    expect(placeableBlock("配合", SOURCE, [])).toMatchObject({ kind: "block", name: "配合", state: "new" });
    const on = { ...definitionOfBlock("配合", SOURCE)!, addedAt: "" };
    expect(placeableBlock("配合", SOURCE, [on])).toMatchObject({ state: "same" });
    expect(placeableBlock("配合", `${SOURCE}salt = 9 g`, [on])).toMatchObject({ state: "differs" });
    // 同じ名前の 1 行が置いてあれば、置き換えになる
    expect(placeableBlock("R", SOURCE, [{ kind: "line", name: "R", source: "R = 8.314", addedAt: "" }])).toMatchObject({ state: "differs" });
  });

  it("まるごとの 1 件は、名前の打ちかけの候補には出さない", () => {
    const shelf = [{ ...definitionOfBlock("flour_mix", SOURCE)!, addedAt: "" }];
    expect(computeDefinitionSuggestion("x = fl", 6, shelf, new Set())).toBeNull();
  });

  it("写すと全部の行が、カーソルの行の上に入る", () => {
    const r = placeDefinition("y = 1", 5, "a = 1\nb = 2");
    expect(r.text).toBe("a = 1\nb = 2\ny = 1");
    expect(r.caret).toBe(r.text.length);
  });
});

describe("重い入力", () => {
  it("極端に長い行でも、名前の候補と名前の読み取りがすぐに終わる", () => {
    const shelf = [{ kind: "line" as const, name: "aa", source: "aa = 1", addedAt: "" }];
    const long = `${"a".repeat(50_000)}!`;
    const started = performance.now();
    expect(computeDefinitionSuggestion(long, long.length, shelf, new Set())).toBeNull();
    expect(definedNames(`x${" ".repeat(30_000)}`).size).toBe(0);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("この計算から置く行は、多くても 40 件まで並べる", () => {
    const source = Array.from({ length: 100 }, (_, i) => `a${i} = ${i}`).join("\n");
    expect(placeableLines(source, [])).toHaveLength(40);
  });
});
