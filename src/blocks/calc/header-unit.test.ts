// 表の見出しに書いた単位の読み取りと、計算での使われ方
import { beforeAll, describe, expect, it } from "vitest";
import type { MathJsInstance } from "mathjs";
import { headerUnitsOf, nameWithoutUnit, writtenUnit } from "./header-unit";
import { loadMathJs } from "./mathjs-loader";
import { evaluateSource, headerUnitLines, type HeaderUnitOptions } from "./engine";
import { buildCalcView } from "./table-view";
import { buildTableIndex, collectTableColumns } from "./table-scope";
import { borrowedLines, collectCalcSources, sourcesAbove } from "./chain";

let math: MathJsInstance;
beforeAll(async () => {
  math = (await loadMathJs()) as unknown as MathJsInstance;
});

describe("writtenUnit", () => {
  it.each([
    ["Resistivity (mΩ cm)", "mohm cm"],
    ["抵抗率（mΩ·cm）", "mohm cm"],
    ["rho (mohm-cm)", "mohm cm"],
    ["T / K", "K"],
    ["T [K]", "K"],
    ["S (µV/K)", "uV / K"],
    ["S (μV K⁻¹)", "uV K^-1"],
    ["κ (W/m K)", "W / (m K)"],
    ["κ (W/m·K)", "W / (m K)"],
    ["κ (W/(m K))", "W / (m K)"],
    ["κ (W/mK)", "W / (m K)"],
    ["κ / W/(m K)", "W / (m K)"],
    ["Cp (J/g/K)", "J / (g K)"],
    ["1000/T (1/K)", "K^-1"],
    ["密度 (g/cm3)", "g / cm^3"],
    ["μ (cm²/Vs)", "cm^2 / (V s)"],
    ["容量 (mAh/g)", "mAh / g"],
    ["P (Torr)", "torr"],
    ["a (Å)", "angstrom"],
    ["試料電流 (A)", "A"],
    ["Equilibrium temperature (K)", "K"],
    ["Spin relaxation time (s)", "s"],
    ["Vanadium redox potential (V)", "V"],
    ["Humidity exposure time (h)", "h"],
    ["Tc / K", "K"],
    ["Vg / V", "V"],
    ["Id / A", "A"],
    ["σ (MS/m)", "MS / m"],
    ["Jc (MA/cm2)", "MA / cm^2"],
    ["E (GPa)", "GPa"],
  ])("%s → %s", (header, unit) => expect(writtenUnit(math, header)).toBe(unit));

  it.each([
    "T (℃)", "T (°C)", "T (degC)", "2θ (deg)", "角度 (rad)", "Q (C)", "Mg (Mg)", "pH (pH)", "濃度 (%)", "I (a.u.)",
    "強度 (counts)", "n (10^20 cm^-3)", "S/N", "Ca / P", "濃度 (H2O)", "E (V vs. RHE)", "試料名", "(K)", "", "x (",
    // 量の記号・略語・比
    "Glass transition (Tg)", "Curie temperature (TC)", "x (TK)", "x (Ms)", "x (MA)", "Time (t)", "Mass (m)", "体積 (V)", "温度 (T)", "面積 (A)",
    "Na / K", "Ti / V", "w / h", "max / min", "out / in", "CTE / µm/mK",
  ])("%s は数のまま", (header) => expect(writtenUnit(math, header)).toBeNull());
});

describe("headerUnitsOf", () => {
  it("呼び分けの括弧は単位とみなさない", () => {
    for (const headers of [["試料 (A)", "試料 (B)"], ["値 (min)", "値 (max)"], ["含有量 (K)", "含有量 (Fe)"]]) {
      expect([...headerUnitsOf(math, headers)]).toEqual([]);
    }
  });
  it("同じ量を別の単位で並べた表では、単位として使う", () => {
    expect([...headerUnitsOf(math, ["温度 (K)", "温度 (℃)"])]).toEqual([["温度 (K)", "K"]]);
    expect([...headerUnitsOf(math, ["量 (g)", "量 (mol)"])]).toEqual([["量 (g)", "g"], ["量 (mol)", "mol"]]);
  });
  it("見せる単位と同じときだけ、名前から単位を外す", () => {
    expect(nameWithoutUnit(math, "抵抗率 (mΩ cm)", "mohm cm")).toBe("抵抗率");
    expect(nameWithoutUnit(math, "抵抗率 (mΩ cm)", "ohm m")).toBe("抵抗率 (mΩ cm)");
    expect(nameWithoutUnit(math, "試料 (A)", "")).toBe("試料 (A)");
  });
});

const c = (values: (number | null)[], more = {}) => ({ values, ...more });
const tables = {
  P: { "T (K)": c([300, 400]), "rho (mΩ cm)": c([1.16, 1.3]), "S (µV/K)": c([200, 210]), "κ (W/m K)": c([1.5, 1.4]), "T (℃)": c([27, 127]) },
  M: { "量 (g)": c([1, 2, 3], { cellUnits: ["", "kg", ""] }), "幅 (mm)": c([1, 2], { cellUnits: ["", "kg"] }), "厚さ (mm)": c([1, null]) },
};
const own: HeaderUnitOptions = { headerUnits: () => true };
const run = async (source: string, options: HeaderUnitOptions = own, exportNames: string[] = [], names?: any, refs?: any) =>
  evaluateSource(source, tables, exportNames, names, refs, undefined, false, options);
const last = async (source: string, options?: HeaderUnitOptions) => (await run(source, options)).lines.slice(-1)[0];

describe("見出しの単位を使う計算", () => {
  it("使わないブロックは、今までと同じ値", async () => {
    expect((await last('1 / col("P","rho (mΩ cm)")[1]', {})).text).toBe("0.86206897");
  });
  it("導電率と ZT が、単位をそろえて計算できる", async () => {
    expect((await last('1 / col("P","rho (mΩ cm)")[1] to S/cm')).text).toMatch(/^862\.0689\d* S \/ cm$/);
    const zt = await last('(col("P","S (µV/K)")^2 / col("P","rho (mΩ cm)") * col("P","T (K)") / col("P","κ (W/m K)"))[1]');
    expect(Number(zt.text)).toBeCloseTo(((200e-6 ** 2) / 1.16e-5) * 300 / 1.5, 6);
  });
  it("table と cell でも同じ読み方をする", async () => {
    expect((await last('table["P"]["T (K)"][1]')).text).toBe("300 K");
    expect((await run('cell("P","a","T (K)")', own, [], { P: ["a", "b"] })).lines[0].text).toBe("300 K");
  });
  it("℃ は数のまま（273.15 を足して使う）", async () => {
    expect((await last('col("P","T (℃)")[1] + 273.15')).text).toBe("300.15");
  });
  it("セルの単位が勝つ。見出しと合わない単位のセルは、数のまま進めずに言う。空欄は空のまま", async () => {
    expect((await last('sum(col("M","量 (g)")) to g')).text).toBe("2004 g");
    const bad = await last('col("M","幅 (mm)")[1]');
    expect([bad.kind, bad.text]).toEqual(["error", expect.stringContaining("kg")]);
    expect((await last('mean(col("M","厚さ (mm)"))')).text).toBe("1 mm");
  });
  it("誤差や印の付いたセルがあっても、列の単位を落とさない（文書の表から読む）", async () => {
    const read = async (header: string, cells: string[], source: string) => {
      const row = (text: string) => ({ cells: [[{ type: "text", text, styles: {} }]] });
      const blocks = [{ id: "t", type: "table", content: { type: "tableContent", rows: [header, ...cells].map(row) }, children: [] }];
      const index = buildTableIndex(collectTableColumns(blocks, new Map([["t", "P"]])));
      return (await evaluateSource(source, index, [], undefined, undefined, undefined, false, own)).lines[0];
    };
    for (const [header, cell] of [["κ (W/mK)", "1.16 W/mK"], ["Cp (J/g K)", "1.16 J/g K"], ["μ (cm2/Vs)", "1.16 cm2/V s"], ["d (mm)", "1.16 (a)"], ["d (mm)", "1.16 mm ± 0.1"], ["d (mm)", "1.16(2) mm"], ["d (mm)", "1.16 (mm)"], ["Cp (J/(mol K))", "1.16 J/(mol K)"], ["κ (W/(m K))", "1.16 W/(m K)"], ["α (1/K)", "1.16 1/K"], ["T (K)", "1.16 (RT)"]])
      expect((await read(header, [cell, "2"], `col("P","${header}")[1]`)).text, cell).toMatch(/^1\.16 /);
    // 10 の累乗は桁まで数として読み、単位は見出しから付く（0.0012 mm は 1.2 um と出る）
    for (const cell of ["1.2×10^-3", "1.2×10⁻³"])
      expect((await read("d (mm)", [cell, "2"], 'col("P","d (mm)")[1]')).text, cell).toBe("1.2 um");
    expect((await read("d (mm)", ["3*10^19", "2"], 'col("P","d (mm)")[1] / 10^19')).text).toBe("3 mm");
    // 桁や意味の変わる続きは、先頭の数だけで進めない
    for (const cell of ["12:30", "1 000", "3/4", "1.5–2.0", "5+3", "3 個", "1 000 mm", "12 345 mm", "1-2 mm", "5+3 mm", "3/4 mm", "1 1/2 mm", "1 cm 5 mm", "1.2 (千)", "1.2 (k)", "1.2 (×千)"]) {
      const line = await read("d (mm)", [cell, "2"], 'col("P","d (mm)")[1]');
      expect(line.kind === "error" || line.text === "0.0012 mm" || line.text === "1.2e-3 mm", `${cell} → ${line.text}`).toBe(true);
    }
    for (const odd of ["1.16±0.02", "1.16*", "1.16 ※", "1.16†", "1.16 (1)", "1.16 mΩ·cm", "1.16 mΩ cm"])
      for (const cells of [[odd, "1.30"], [odd, odd]])
        expect((await read("rho (mΩ cm)", cells, '1 / col("P","rho (mΩ cm)")[1] to S/cm')).text, odd).toMatch(/^862\.0689/);
    const celsius = await read("T (K)", ["27 ℃", "300"], 'col("P","T (K)")[1]');
    expect(celsius.text).toBe("300.15 K");
  });
  it("関数の定義は、書いたブロックの読み方のまま。行ごとに切り替えられる", async () => {
    const source = 'f(k) = k * col("P","T (K)")[1]\nf(2)\ncol("P","T (K)")[1]';
    expect((await run(source, headerUnitLines([true, false, false]))).lines.map((l) => l.text).slice(1)).toEqual(["600 K", "300"]);
    expect((await run(source, headerUnitLines([false, true, true]))).lines.map((l) => l.text).slice(1)).toEqual(["600", "300 K"]);
  });
  it("同じ名前を自分で決めていたら、そちらを使う", async () => {
    expect((await last("table = 5\ntable * 2")).text).toBe("10");
    expect((await last("col(a, b) = a + b\ncol(1, 2)")).text).toBe("3");
    expect((await last("f(table) = table * 2\nf(4)")).text).toBe("8");
  });
  it("上から借りた行は、元のブロックの読み方を持って来る", () => {
    const blocks = [
      { id: "a", type: "calc", props: { scope: "note", source: "x = 1", units: "header" } },
      { id: "b", type: "calc", props: { scope: "note", source: "y = 2" } },
      { id: "c", type: "calc", props: { scope: "note", source: "x + y", units: "header" } },
    ];
    const above = sourcesAbove(collectCalcSources(blocks), "c")!;
    expect(borrowedLines(above, "x + y")).toEqual([{ blockId: "a", line: "x = 1", headerUnits: true }, { blockId: "b", line: "y = 2" }]);
  });
});

describe("書き戻しと照合", () => {
  const sigma = 'sigma = 1 / col("P","rho (mΩ cm)")';
  it("書く先の見出しの単位に直した数だけを書く。まだ無い列でも同じ", async () => {
    const out = await run(sigma, { ...own, exportColumns: { sigma: { table: "P", column: "σ (S/cm)" } } }, ["sigma"]);
    expect(out.exports.sigma).toEqual(["862.06897", "769.23077"]);
  });
  it("見出しに単位が無い列・換算できない列へは、単位を付けて書く", async () => {
    for (const column of ["σ", "σ (K)"]) {
      const out = await run(sigma, { ...own, exportColumns: { sigma: { table: "P", column } } }, ["sigma"]);
      expect(out.exports.sigma[0]).toMatch(/mohm/);
    }
  });
  it("単位の無い列へは、1 つの単位でそろえて書く", async () => {
    const out = await evaluateSource('v = col("P","V (mV)") * 1', { P: { "V (mV)": c([0.5, 2000]) } }, ["v"], undefined, undefined, undefined, false, own);
    expect(out.exports.v).toEqual(["0.5 mV", "2000 mV"]);
    const q = await evaluateSource('q = col("P","T (K)") * 8.314 J/(mol K)', { P: { "T (K)": c([300]) } }, ["q"], undefined, undefined, undefined, false, own);
    expect(q.exports.q).toEqual(["2494.2 J / mol"]);
  });
  it("基準行のセルの単位が合わなければ、違いを知らせる", async () => {
    const refs = [{ name: "x", table: "Q", row: "a", column: "量 (g)" }];
    const t = { Q: { "量 (g)": c([5], { unit: "mL" }) } };
    const out = await evaluateSource("x = [2 g]", t, ["x"], { Q: ["a"] }, refs, undefined, false, { ...own, exportColumns: { x: { table: "Q", column: "量 (g)" } } });
    expect(out.referenceMismatches).toHaveLength(1);
  });
  it("借りた行だけが見出しの単位を使うときは、書き戻しも照合も今までどおり", async () => {
    const refs = [{ name: "x", table: "P", row: "a", column: "T (K)" }];
    const out = await run('u = col("P","T (K)")\nx = [300, 400]', headerUnitLines([true, false]), [], { P: ["a", "b"] }, refs);
    expect(out.referenceMismatches ?? []).toEqual([]);
  });
});

describe("注意とエラー", () => {
  it("注釈の単位と結果の単位が違えば知らせ、合っていれば何も言わない", async () => {
    expect((await last('1 / col("P","rho (mΩ cm)")  # 導電率 (S/cm)')).warn).toMatch(/to S \/ cm$/);
    expect((await last('1 / col("P","rho (mΩ cm)") to S/cm  # 導電率 (S/cm)')).warn).toBeUndefined();
    expect((await last('1 / col("P","rho (mΩ cm)")  # 導電率 (S/cm)', {})).warn).toBeUndefined();
  });
  it("見出しの単位が付いた列に、同じ単位をもう一度掛けたら知らせる", async () => {
    expect((await last('T = col("P","T (K)") * 1 K')).warn).toMatch(/K/);
    expect((await last('S = table["P"]["S (µV/K)"] * 1e-6 V/K')).warn).toBeTruthy();
    for (const ok of ['T = col("P","T (K)") * 2', 'k = 1 mm\nA = col("M","厚さ (mm)") * k', 'col("P","T (K)") * 8.314 J/(mol K)', 'col("P","T (℃)") * 1 K', 'col("M","厚さ (mm)")^2', 'col("M","厚さ (mm)") * 5 mm', 'col("M","厚さ (mm)")  # 質量 (m)', 'col("P","T (K)")  # 時間 (t)'])
      expect((await last(ok)).warn, ok).toBeUndefined();
  });
  it("単位の付いた値と数を混ぜた式は、直し方を言う", async () => {
    for (const source of ['col("P","T (K)") + 1', 'log10(col("P","T (K)")[1])', 'round(col("P","T (K)"), 1)', 'col("P","T (K)") > 2', 'col("P","T (℃)") to K']) {
      const line = await last(source);
      expect(line.kind).toBe("error");
      expect(line.text).not.toMatch(/Unexpected type|Too few/);
    }
  });
});

describe("結果の表", () => {
  it("表から読んだ列は、書いてある単位と数のまま（h^-1 を Hz に直さない）", async () => {
    const v = await buildCalcView('x = col("R","rate (h-1)")\nx * 2', { R: { "rate (h-1)": c([3600, 7200]) } }, undefined, own);
    expect([v.groups[0].columns[0].unit, v.groups[0].columns[0].fullCells]).toEqual(["h^-1", ["3600", "7200"]]);
  });
  it("ほかの行に kg を書いても、g の列は g のまま。同じ列を 2 回並べない", async () => {
    const t = { L: { "Weight (g)": c([716, 727]), "Volume (L)": c([2.6, 2.8]) } };
    const v = await buildCalcView('mass = col("L","Weight (g)")\ntwice = mass * 2\nd = mass / col("L","Volume (L)") to kg/m^3', t, undefined, own);
    expect(v.groups[0].columns.map((x) => [x.name, x.unit, x.fullCells[0]])).toEqual([
      ["mass", "g", "716"],
      ["Volume (L)", "L", "2.6"],
      ["twice", "g", "1432"],
      ["d", "kg / m^3", "275.38462"],
    ]);
  });
  it("見出しは名前と単位を 1 回ずつ。使わないブロックは今までどおり", async () => {
    const source = 'sigma = 1 / col("P","rho (mΩ cm)") to S/cm  # 導電率 (S/cm)';
    const heads = (v: Awaited<ReturnType<typeof buildCalcView>>) => v.groups.flatMap((g) => g.columns).map((x) => [x.heading ?? x.label ?? x.name, x.unit]);
    expect(heads(await buildCalcView(source, tables, undefined, own))).toEqual([["rho", "mohm cm"], ["導電率", "S / cm"]]);
    expect(heads(await buildCalcView('x = col("P","rho (mΩ cm)") * 2', tables))[0]).toEqual(["rho (mΩ cm)", ""]);
  });
});

describe("単位の所に書かれた文字が、オブジェクトが元から持つ名前のとき", () => {
  // 見出しは利用者（共有ノートなら他人）の文字。表を素の添字で引くと、継承した関数が返って .test が無く落ちる
  const NAMES = ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"];
  it.each(NAMES)("%s は単位として読まず、投げない", (name) => {
    for (const header of [`x (${name})`, `x [${name}]`, `x / ${name}`]) {
      expect(() => writtenUnit(math, header), header).not.toThrow();
      expect(writtenUnit(math, header), header).toBeNull();
    }
  });
  it("同じ表のほかの列の単位は、今までどおり読める", () => {
    expect([...headerUnitsOf(math, ["x (constructor)", "T (K)", "y (__proto__)"]).entries()]).toEqual([["T (K)", "K"]]);
  });
  it("そういう見出しの表を読む計算も、止まらずに答えを返す", async () => {
    const t = { P: { "x (constructor)": c([1, 2]), "T (K)": c([300, 310]), "y (__proto__)": c([3, 4]) } };
    const source = 't = col("P","T (K)") * 2\nx = col("P","x (constructor)") * 2';
    const out = await evaluateSource(source, t, [], undefined, undefined, undefined, false, own);
    expect(out.lines.map((l) => [l.kind, l.text])).toEqual([
      ["value", "[600 K, 620 K]"],
      ["value", "[2, 4]"],
    ]);
  });
});
