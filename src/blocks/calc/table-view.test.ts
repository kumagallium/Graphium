import { describe, expect, it } from "vitest";
import { alignCells, borrowedItems, buildCalcView, sliceView, trailingComment, type CalcViewColumn } from "./table-view";
import { evaluateSource } from "./engine";
import { ZT_BLOCKS, ZT_SOURCE, ZT_TABLES } from "./table-view.fixture";

const col = (values: (number | null)[], unit?: string) => ({ values, ...(unit ? { unit } : {}) });
const names = (cols: CalcViewColumn[]) => cols.map((c) => c.name);

describe("buildCalcView: ZT の例", () => {
  it("行のそろう列だけを 1 つの表に並べ、近似で読み直した値は読み直した側の表に入る", async () => {
    const view = await buildCalcView(ZT_SOURCE, ZT_TABLES);
    expect(view.errors).toEqual([]);
    expect(view.groups.map((g) => [g.tables, names(g.columns)])).toEqual([
      [["Laser Flash"], ["T_lf", "a_lf"]],
      [["ZEM-1"], ["T", "Sb", "sigma", "alpha", "kappa", "ZT"]],
    ]);
    expect(view.groups[1].columns.map((c) => c.role)).toEqual([
      "input", "input", "input", "intermediate", "intermediate", "result",
    ]);
    expect(view.scalars.map((s) => s.name)).toEqual(["R", "M", "D", "Cp"]);
  });

  it("単位は見出しに 1 つ、セルは数だけ。ZT は無次元で、手計算と合う", async () => {
    const view = await buildCalcView(ZT_SOURCE, ZT_TABLES);
    const by = Object.fromEntries(view.groups[1].columns.map((c) => [c.name, c]));
    expect(by.T.unit).toBe("K");
    expect(by.Sb.unit).toBe("uV / K");
    expect(by.kappa.unit).toBe("W / (m K)");
    expect(by.ZT.unit).toBe("");
    const i = 2;
    const kappa = Number(by.alpha.fullCells[i]) * 1e-6 * ((3 * 8.314) / 63) * 1000 * 6500;
    expect(Number(by.kappa.fullCells[i])).toBeCloseTo(kappa, 5);
    const S = Number(by.Sb.fullCells[i]) * 1e-6;
    const sigma = ZT_TABLES["ZEM-1"]["電気伝導率 (S/cm)"].values[i]! * 100;
    expect(Number(by.ZT.fullCells[i])).toBeCloseTo((S * S * sigma * Number(by.T.fullCells[i])) / kappa, 5);
  });

  it("使った値・注釈・近似の点・範囲外の注意が取れる", async () => {
    const view = await buildCalcView(ZT_SOURCE, ZT_TABLES);
    const all = [...view.groups.flatMap((g) => g.columns), ...view.scalars, ...view.fits];
    const nameOf = (id: string) => all.find((x) => x.id === id)!.name;
    const kappa = all.find((x) => x.name === "kappa")!;
    expect(kappa.uses.map(nameOf)).toEqual(["alpha", "Cp", "D"]);
    expect(kappa.label).toBe("熱伝導率 κ");
    expect(kappa.expression).toBe("alpha * Cp * D to W/(m K)");
    const fit = view.fits[0];
    expect(fit.points).toHaveLength(5);
    expect(fit.readAt).toEqual(ZT_TABLES["ZEM-1"]["温度 (K)"].values);
    expect(all.find((x) => x.name === "alpha")!.warn).toBeTruthy();
  });
});

describe("buildCalcView: 分け方", () => {
  const tables = { A: { x: col([1, 2, 3]), y: col([4, 5, 6]) }, B: { z: col([7, 8, 9]) } };

  it("長さが同じでも、別の表の列は並べない", async () => {
    const view = await buildCalcView('p = col("A","x") * 2\nq = col("B","z") * 2', tables);
    expect(view.groups.map((g) => names(g.columns))).toEqual([["x", "p"], ["z", "q"]]);
  });

  it("行ごとに組み合わせた表は 1 つにまとめる", async () => {
    const view = await buildCalcView('p = col("A","x") + col("B","z")', tables);
    expect(view.groups.map((g) => g.tables)).toEqual([["A", "B"]]);
  });

  it("合計にまとめた列は、行のそろいに数えない", async () => {
    const view = await buildCalcView('p = col("A","x") / sum(col("B","z"))', tables);
    expect(view.groups.map((g) => names(g.columns))).toEqual([["x", "p"], ["z"]]);
  });

  it("値を変える係数は入力でなく計算として扱う", async () => {
    const view = await buildCalcView('p = col("A","x") * 1.02', tables);
    expect(view.groups[0].columns.map((c) => [c.name, c.role])).toEqual([["x", "input"], ["p", "result"]]);
  });

  it("付け直した変数は、その時点の値を指す", async () => {
    const view = await buildCalcView("a = 1\nb = a + 1\na = 10\nc = a + 1");
    const b = view.scalars.find((s) => s.name === "b")!;
    const c = view.scalars.find((s) => s.name === "c")!;
    expect([b.uses, c.uses]).toEqual([["line:0"], ["line:2"]]);
  });

  it("空欄は空のまま行を保ち、読めない行は errors に出す", async () => {
    const view = await buildCalcView('p = col("A","x") * 2\nq = nope + 1', { A: { x: col([1, null, 3]) } });
    expect(view.groups[0].columns.find((c) => c.name === "p")!.cells).toEqual(["2", "", "6"]);
    expect(view.errors.map((e) => e.line)).toEqual([2]);
  });

  it("cell() と配列の直書きも扱う", async () => {
    const view = await buildCalcView(
      'w = cell("A","r2","x")\nt = [1, 2, 3]\nk = [3, 5, 7]\nc = polyfit(t, k, 1)',
      tables,
      { A: ["r1", "r2", "r3"] },
    );
    expect(view.scalars.find((s) => s.name === "w")!.text).toBe("2");
    expect(view.groups.map((g) => names(g.columns))).toEqual([["t", "k"]]);
  });
});

describe("trailingComment", () => {
  it("文字列の中の # は注釈にしない", () => {
    expect(trailingComment('x = col("表 #1","a") # 温度')).toBe("温度");
    expect(trailingComment('x = col("表 #1","a")')).toBeUndefined();
  });
});

describe("alignCells", () => {
  it("計算した列は小数の桁をそろえ、要らない 0 は並べない", () => {
    expect(alignCells([1.25521, 0.86818], ["1.25521", "0.86818"])).toEqual(["1.255", "0.868"]);
    expect(alignCells([65, 70, NaN], ["65", "70", ""])).toEqual(["65", "70", ""]);
  });
  it("大きさが大きくばらつく列は、小さい値を 0 に潰さない", () => {
    expect(alignCells([1000, 0.0123456], ["1000", "0.0123456"])).toEqual(["1000", "0.012346"]);
  });
});

describe("sliceView", () => {
  it("区切りごとに、その行で作った値と使った入力だけを残す", async () => {
    const view = await buildCalcView(ZT_SOURCE, ZT_TABLES);
    let at = 0;
    const parts = ZT_SOURCE.split("\n\n").map((text) => {
      const from = at;
      at += text.split("\n").length + 1; // 区切りの空行の分
      return sliceView(view, from, at);
    });
    expect(parts.map((p) => [p.scalars.map((i) => i.name), p.fits.map((i) => i.name), p.groups.map((g) => names(g.columns))])).toEqual([
      [["R", "M", "D", "Cp"], [], []],
      [[], ["fit"], [["T_lf", "a_lf"]]],
      [[], [], [["T", "Sb", "sigma", "alpha", "kappa", "ZT"]]],
    ]);
  });
});

describe("ブロックをまたぐ計算", () => {
  it("3 つに分けても 1 つで書いたときと同じ ZT になり、S という変数が単位の S を隠さない", async () => {
    const zt = (v: Awaited<ReturnType<typeof buildCalcView>>) =>
      v.groups.flatMap((g) => g.columns).find((c) => c.name === "ZT")!;
    const one = zt(await buildCalcView(ZT_SOURCE, ZT_TABLES));
    const source = ZT_BLOCKS.map((b) => b.source).join("\n");
    const split = await buildCalcView(source, ZT_TABLES, undefined, { unitsFirst: true });
    expect(zt(split).fullCells).toEqual(one.fullCells);
    expect(zt(split).unit).toBe("");
    // 決まりを使わないと単位が崩れる（この決まりが要る理由）
    expect(zt(await buildCalcView(source, ZT_TABLES)).unit).not.toBe("");
    const from = ZT_BLOCKS[0].source.split("\n").length + ZT_BLOCKS[1].source.split("\n").length;
    expect(borrowedItems(split, from, Infinity).map((i) => i.name)).toEqual(["D", "Cp", "fit"]);
  });

  it("単位として読むのは数の後ろと to の後ろだけ", async () => {
    const text = async (s: string) => (await evaluateSource(s, undefined, undefined, undefined, undefined, undefined, true)).lines.slice(-1)[0].text;
    expect(await text("m = 5\n3 m")).toBe("3 m");
    expect(await text("m = 5\n3 * m")).toBe("15");
    expect(await text("x = 5\n2 x")).toBe("10");
    expect(await text("m = 2 g\n10 g / m")).toBe("5");
    expect(await text("K = 7\nuV = 3\n4 uV/K")).toBe("4 uV / K");
    expect(await text("g = 1\nK = 2\n4 J/(g K)")).toBe("4 J / (g K)");
    expect(await text("m = 5\n300 cm to m")).toBe("3 m");
    expect(await text("min = 1\nx1 = 4\nx1 * min")).toBe("4");
    // 既定では、いままでどおり変数が勝つ
    expect((await evaluateSource("m = 5\n3 m")).lines[1].text).toBe("15");
  });
});

describe("大きな表", () => {
  it("描く行だけを組み立て、長さは全体で持つ。10 万点の近似でも落ちない", async () => {
    const n = 100_000;
    const x = Array.from({ length: n }, (_, i) => i / n);
    const view = await buildCalcView('x = col("D","x") * 1 K\ny = x * 2\nf = polyfit(x, y, 1)\nz = polyval(f, x)', { D: { x: { values: x } } });
    expect(view.failed).toBeUndefined();
    expect(view.groups[0].rowCount).toBe(n);
    expect(view.groups[0].columns.map((c) => c.cells.length)).toEqual([200, 200, 200]);
    expect(view.fits[0].points.length).toBe(200);
  }, 60_000);
});

describe("行の名前と、上のブロックの列", () => {
  const tables = { 秤量表: { 質量: { values: [3.56, 1.44] } } };
  it("1 列目の文字を行の名前に付ける。並んでいる列と同じ中身なら付けない", async () => {
    const named = await buildCalcView('m = col("秤量表","質量") * 2', tables, { 秤量表: ["BaCO3", "TiO2"] });
    expect(named.groups[0].rowLabels).toEqual(["BaCO3", "TiO2"]);
    const same = await buildCalcView('m = col("秤量表","質量") * 2', tables, { 秤量表: ["3.56", "1.44"] });
    expect(same.groups[0].rowLabels).toBeUndefined();
  });
  it("上のブロックで作った列は、使うブロックでは入力として並べる", async () => {
    const view = await buildCalcView('T = col("秤量表","質量") * 1 K\na = T * 2\nb = a * 3', tables);
    expect(sliceView(view, 2, 3).groups[0].columns.map((c) => [c.name, c.role])).toEqual([["T", "input"], ["a", "input"], ["b", "result"]]);
  });
});
