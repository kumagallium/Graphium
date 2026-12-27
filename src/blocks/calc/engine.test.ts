// calc ブロック評価エンジンのテスト
import { describe, it, expect } from "vitest";
import { evaluateSource, isCommentLine, withinEditDistance } from "./engine";

describe("evaluateSource", () => {
  it("空行とコメント行を素通しする", async () => {
    const { lines: results } = await evaluateSource("# コメント\n\n// slash comment\n1 + 1");
    expect(results.map((r) => r.kind)).toEqual(["comment", "empty", "comment", "value"]);
    expect(results[3].text).toBe("2");
  });

  it("変数代入を後続行から参照できる（ブロック内スコープ）", async () => {
    const { lines: results } = await evaluateSource("x = 3\ny = 4\nsqrt(x^2 + y^2)");
    expect(results[2]).toEqual({ kind: "value", text: "5" });
  });

  it("単位付き計算と単位換算ができる", async () => {
    const { lines: results } = await evaluateSource("target = 5 g\ntarget / (2.5 g/mol)\n1 atm to kPa");
    expect(results[1].kind).toBe("value");
    expect(results[1].text).toBe("2 mol");
    expect(results[2].text).toMatch(/^101\.325 kPa$/);
  });

  it("秤量計算の代表例が解ける", async () => {
    const source = [
      "target = 5 g",
      "BaTiO3 = 233.19 g/mol",
      "BaCO3 = 197.34 g/mol",
      "mol = target / BaTiO3",
      "mol * BaCO3 to g",
    ].join("\n");
    const { lines: results } = await evaluateSource(source);
    const last = results[4];
    expect(last.kind).toBe("value");
    // 5 / 233.19 * 197.34 = 4.2313135... g（精度 8 桁で丸め）
    expect(last.text).toBe("4.2313135 g");
  });

  it("表の列を文字列キーで参照して集計できる", async () => {
    // mathjs の識別子は ASCII 限定なので、日本語名は文字列キーで引く
    const tables = {
      秤量表: {
        質量: { values: [0.5, 0.33] },
        モル質量: { values: [197.34, 79.87] },
      },
    };
    const { lines: results } = await evaluateSource(
      'total = sum(table["秤量表"]["質量"])\nmean(table["秤量表"]["モル質量"])\ntotal * 2',
      tables
    );
    expect(results[0]).toEqual({ kind: "value", text: "0.83" });
    expect(results[1]).toEqual({ kind: "value", text: "138.605" });
    expect(results[2]).toEqual({ kind: "value", text: "1.66" });
  });

  it("col() でも同じ列を引ける（短い書き方）", async () => {
    const tables = { 秤量表: { 質量: { values: [1, 2, 3] } } };
    const { lines: results } = await evaluateSource('sum(col("秤量表", "質量"))', tables);
    expect(results[0]).toEqual({ kind: "value", text: "6" });
  });

  it("col() の無い表・無い列は理由の分かるエラーになる", async () => {
    const tables = { 秤量表: { 質量: { values: [1] } } };
    const { lines: results } = await evaluateSource(
      'sum(col("無い表", "質量"))\nsum(col("秤量表", "無い列"))',
      tables
    );
    expect(results[0].kind).toBe("error");
    expect(results[0].text).toMatch(/table not found/);
    expect(results[1].kind).toBe("error");
    expect(results[1].text).toMatch(/column not found/);
  });

  it("列内で単位が揃っていれば、単位ごと計算される", async () => {
    const tables = { 秤量表: { 質量: { values: [1, 2], unit: "g" } } };
    const { lines: results } = await evaluateSource(
      'total = sum(table["秤量表"]["質量"])\ntotal / 2',
      tables
    );
    expect(results[0]).toEqual({ kind: "value", text: "3 g" });
    expect(results[1]).toEqual({ kind: "value", text: "1.5 g" });
  });

  it("exportNames の変数はセルに書ける文字列になる（スカラー・配列・単位付き）", async () => {
    const tables = { 秤量表: { 質量: { values: [1, 2], unit: "g" } } };
    const { exports } = await evaluateSource(
      'total = sum(table["秤量表"]["質量"])\ndoubled = table["秤量表"]["質量"] * 2\nf(x) = x^2\nplain = 1.5',
      tables,
      ["total", "doubled", "f", "plain", "missing"],
    );
    expect(exports.total).toEqual(["3 g"]);
    expect(exports.doubled).toEqual(["2 g", "4 g"]);
    expect(exports.plain).toEqual(["1.5"]);
    // 関数・未定義の変数はセルに書けないので含まれない
    expect(exports.f).toBeUndefined();
    expect(exports.missing).toBeUndefined();
  });

  it("mathjs が知らない単位（個 など）は素の数値として計算される", async () => {
    const tables = { 集計: { 個数: { values: [3, 4], unit: "個" } } };
    const { lines: results } = await evaluateSource('sum(table["集計"]["個数"])', tables);
    expect(results[0]).toEqual({ kind: "value", text: "7" });
  });

  it("table という名前に代入したら、以降はそちらが勝つ", async () => {
    const tables = { 秤量表: { 質量: { values: [1] } } };
    const { lines: results } = await evaluateSource("table = 5\ntable + 1", tables);
    expect(results[1]).toEqual({ kind: "value", text: "6" });
  });

  it("表スコープを渡さなければ参照はエラー（他の行は動く）", async () => {
    const { lines: results } = await evaluateSource('sum(table["秤量表"]["質量"])\n2 + 3');
    expect(results[0].kind).toBe("error");
    expect(results[1]).toEqual({ kind: "value", text: "5" });
  });

  it("エラー行があっても他の行の評価は続く", async () => {
    const { lines: results } = await evaluateSource("nope + 1\n2 * 3");
    expect(results[0].kind).toBe("error");
    expect(results[1]).toEqual({ kind: "value", text: "6" });
  });

  it("評価ごとにスコープがリセットされる（前回の変数が残らない）", async () => {
    await evaluateSource("leak = 42");
    const { lines: results } = await evaluateSource("leak + 1");
    expect(results[0].kind).toBe("error");
  });

  it("import は無効化されている", async () => {
    const { lines: results } = await evaluateSource('import("something")');
    expect(results[0].kind).toBe("error");
  });
});

describe("多項式フィットで測定温度をそろえる", () => {
  // 熱電材料: κ は laser flash、S・σ は ZEM で測るので温度点がそろわない。
  // κ を 4 次で当てて電気特性側の温度で評価し直す、という現場の手順をそのまま書けるか
  const kappaT = [300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800];
  const kappaModel = (T: number) => 1e-9 * T ** 4 - 2e-6 * T ** 3 + 1.5e-3 * T ** 2 - 0.5 * T + 100;
  const elecT = [323, 373, 423, 473, 523];

  const tables = {
    熱伝導率: {
      T: { values: kappaT, unit: "K" },
      κ: { values: kappaT.map(kappaModel) },
    },
    電気特性: {
      T: { values: elecT, unit: "K" },
      S: { values: [120, 140, 160, 180, 200] },
      σ: { values: [900, 850, 800, 750, 700] },
    },
  };

  it("κ をフィットして電気特性の温度で ZT まで計算できる", async () => {
    const source = [
      'c = polyfit(col("熱伝導率","T"), col("熱伝導率","κ"), 4)',
      'kappaE = polyval(c, col("電気特性","T"))',
      // 明示の .^ / .* / ./ もそのまま通る（* / ^ と同じ、同じ行の値どうしの計算）
      'ZT = col("電気特性","S") .^ 2 .* col("電気特性","σ") .* col("電気特性","T") ./ kappaE',
    ].join("\n");
    const { lines, exports } = await evaluateSource(source, tables, ["kappaE", "ZT"]);
    expect(lines.map((r) => r.kind)).toEqual(["value", "value", "value"]);
    // フィット行は係数の羅列ではなく、次数と当てはまりを見せる
    expect(lines[0].text).toContain("4");
    expect(lines[0].text).toContain("R²");
    // 適用範囲は行に収まらないので hover 用の補足に回す
    expect(lines[0].detail).toContain("300");
    expect(lines[0].detail).toContain("800");
    expect(lines[0].detail).toContain("11");
    // 電気特性側の温度点の数だけ値が並び、そのまま列に書き戻せる
    expect(exports.kappaE).toHaveLength(elecT.length);
    expect(exports.ZT).toHaveLength(elecT.length);
    expect(Number(exports.kappaE[0])).toBeCloseTo(kappaModel(323), 6);
  });

  it("フィット以外の行には補足を付けない", async () => {
    const { lines } = await evaluateSource("1 + 1");
    expect(lines[0].detail).toBeUndefined();
  });

  it("フィット範囲の外で評価した行には警告が付く（値は返す）", async () => {
    const narrow = {
      熱伝導率: { T: { values: [400, 450, 500, 550] }, κ: { values: [3, 2.8, 2.6, 2.4] } },
      電気特性: { T: { values: [300, 450, 700] } },
    };
    const source = [
      'c = polyfit(col("熱伝導率","T"), col("熱伝導率","κ"), 1)',
      'kappaE = polyval(c, col("電気特性","T"))',
    ].join("\n");
    const { lines, exports } = await evaluateSource(source, narrow, ["kappaE"]);
    expect(lines[0].warn).toBeUndefined();
    expect(lines[1].kind).toBe("value");
    expect(lines[1].warn).toBeTruthy();
    expect(lines[1].warn).toContain("300");
    expect(lines[1].warn).toContain("700");
    // フィット範囲（400〜550）ではなく、はみ出した値の側を出す
    expect(lines[1].warn).not.toContain("400");
    // 警告が出ても値は揃っている
    expect(exports.kappaE).toHaveLength(3);
  });

  it("近似は fit(T) の形でも呼べて、polyval と同じ値になる", async () => {
    const source = [
      "c = polyfit([1, 2, 3], [2, 4, 6], 1)",
      "a = polyval(c, 2.5)",
      "b = c(2.5)",
      // 列・入れ子・関数の定義の中でも同じ
      "cols = c([1.5, 2.5])",
      "nested = c(c(1))",
      "f(T) = c(T) * 10",
      "viaF = f(2.5)",
      // 範囲の外は、同じように注意が出る
      "outside = c(100)",
    ].join("\n");
    const { lines, exports } = await evaluateSource(source, undefined, ["cols"]);
    expect(lines.map((r) => r.kind)).toEqual(["value", "value", "value", "value", "value", "value", "value", "value"]);
    expect(lines[2].text).toBe(lines[1].text);
    expect(exports.cols).toHaveLength(2);
    expect(Number(lines[4].text)).toBeCloseTo(4, 6);
    expect(Number(lines[6].text)).toBeCloseTo(50, 6);
    expect(lines[7].warn).toBeTruthy();
  });

  it("関数の引数が近似と同じ名前なら、引数のほうを指す", async () => {
    const source = ["c = polyfit([1, 2, 3], [2, 4, 6], 1)", "g(x) = x * 2", "apply(c, x) = c(x)", "r = apply(g, 4)"].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines[3]).toMatchObject({ kind: "value", text: "8" });
  });

  it("近似でない値を関数の形で呼ぶと、今までどおりエラーになる", async () => {
    const { lines } = await evaluateSource(["a = 3", "a(2)"].join("\n"));
    expect(lines[1].kind).toBe("error");
  });

  it("警告は行をまたいで持ち越さない", async () => {
    const source = [
      "c = polyfit([1, 2, 3], [1, 2, 3], 1)",
      "outside = polyval(c, 100)",
      "inside = polyval(c, 2)",
    ].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines[1].warn).toBeTruthy();
    // 1 点だけなら範囲ではなくその値を出す
    expect(lines[1].warn).toContain("100");
    expect(lines[2].warn).toBeUndefined();
  });

  it("点数不足などはその行だけエラーになり、他の行は動く", async () => {
    const source = ["bad = polyfit([1, 2], [1, 2], 4)", "1 + 1"].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines[0].kind).toBe("error");
    expect(lines[1]).toEqual({ kind: "value", text: "2" });
  });

  it("y の単位はフィットを通り抜けて結果に戻る（ZT が無次元になる）", async () => {
    const withUnits = {
      熱伝導率: {
        T: { values: [300, 400, 500, 600], unit: "K" },
        κ: { values: [4, 3, 2.5, 2.2], unit: "W / (m K)" },
      },
      電気特性: { T: { values: [350, 450], unit: "K" } },
    };
    const source = [
      'c = polyfit(col("熱伝導率","T"), col("熱伝導率","κ"), 2)',
      'kappaE = polyval(c, col("電気特性","T"))',
      "kappaE[1] * (1 m * 1 K / 1 W)",
    ].join("\n");
    const { lines } = await evaluateSource(source, withUnits);
    expect(lines[1].kind).toBe("value");
    // 単位が保たれていれば W/(m K) と m·K/W が打ち消えて無次元になる
    expect(lines[2].kind).toBe("value");
    expect(lines[2].text).not.toMatch(/[A-Za-z]/);
  });

  it("x の単位が違っても換算してから当てる（℃ と K の取り違えを潰す）", async () => {
    const mixed = {
      熱伝導率: {
        T: { values: [300, 400, 500], unit: "K" },
        κ: { values: [3, 2, 1] },
      },
      // 相手の表は摂氏で記録されている
      電気特性: { T: { values: [26.85], unit: "degC" } },
    };
    const source = [
      'c = polyfit(col("熱伝導率","T"), col("熱伝導率","κ"), 1)',
      'kappaE = polyval(c, col("電気特性","T"))',
    ].join("\n");
    const { exports } = await evaluateSource(source, mixed, ["kappaE"]);
    // 26.85 ℃ = 300 K → κ = 3。単位を無視すると 26.85 K として評価され桁が違う
    expect(Number(exports.kappaE[0])).toBeCloseTo(3, 3);
  });

  // 列どうしの * / ^ は行列演算ではなく、同じ行の値どうしの計算にする。
  // 利用者は col("表","投入量")/col("表","MW") と書き、行列の割り算
  // （"Matrix must be square"）で ? になっていた
  const stoich = {
    "表 1": {
      MW: { values: [180, 100] },
      投入量: { values: [100, 50] },
    },
  };

  it("列どうしの / * ^ は同じ行の値どうしで計算する", async () => {
    const source = [
      'col("表 1","投入量") / col("表 1","MW")',
      'col("表 1","投入量") * col("表 1","MW")',
      'col("表 1","MW") ^ 2',
    ].join("\n");
    const { lines } = await evaluateSource(source, stoich);
    expect(lines.map((r) => r.kind)).toEqual(["value", "value", "value"]);
    expect(lines[0].text).toBe("[0.55555556, 0.5]");
    // 以前は内積のスカラー（23000）が黙って返っていた
    expect(lines[1].text).toBe("[18000, 5000]");
    expect(lines[2].text).toBe("[32400, 10000]");
  });

  it("3 つ以上つないだ * / ^ も、内側まで同じ行の値どうしで計算する", async () => {
    // ZT = S^2 T / (ρ κ) のような式。内側の S * S が内積のスカラー（行列積）のまま残り、
    // 黙って違う値になっていた（外側の演算子だけが行ごとに置き換わっていた）
    const tables = {
      t: { S: { values: [2, 3] }, T: { values: [10, 100] }, r: { values: [4, 5] } },
    };
    const source = [
      'col("t","S") * col("t","S") * col("t","T")',
      'col("t","T") / (col("t","r") * col("t","S"))',
      '(col("t","S") * col("t","r")) ^ 2',
      'col("t","S") ^ 2 * col("t","T") / col("t","r")',
    ].join("\n");
    const { lines } = await evaluateSource(source, tables);
    expect(lines.map((r) => r.text)).toEqual(["[40, 900]", "[1.25, 6.6666667]", "[64, 225]", "[10, 180]"]);
  });

  it("単位の揃った列どうしの割り算は、単位も行ごとに付く", async () => {
    const tables = {
      "表 1": {
        MW: { values: [180, 100], unit: "g/mol" },
        投入量: { values: [100, 50], unit: "g" },
      },
    };
    const { lines } = await evaluateSource('col("表 1","投入量") / col("表 1","MW")', tables);
    expect(lines[0].text).toBe("[0.55555556 mol, 0.5 mol]");
  });

  it("明示の .* ./ .^ も同じ結果になる", async () => {
    const { lines } = await evaluateSource(
      'col("表 1","投入量") ./ col("表 1","MW")\ncol("表 1","MW") .^ 2',
      stoich,
    );
    expect(lines[0].text).toBe("[0.55555556, 0.5]");
    expect(lines[1].text).toBe("[32400, 10000]");
  });

  it("スカラーと単位付き数量の計算は行ごと化で変わらない", async () => {
    const source = [
      "target = 5 g",
      "BaCO3 = 197.34 g/mol",
      "BaTiO3 = 233.19 g/mol",
      "mol = target / BaTiO3",
      "mol * BaCO3 to g",
      "2^10",
      "(3 m)^2",
    ].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines.map((r) => r.kind)).toEqual(Array(7).fill("value"));
    expect(lines[3].text).toBe("21.441743 mmol");
    expect(lines[4].text).toBe("4.2313135 g");
    expect(lines[5].text).toBe("1024");
    expect(lines[6].text).toBe("9 m^2");
  });

  it("col(…) = 式 と書いたら、変数に入れて ⇥ で書き戻す案内を、その表・列・右辺の例つきで返す", async () => {
    const { lines } = await evaluateSource(
      'col("表 1","モル") = col("表 1","投入量") / col("表 1","MW")',
      stoich,
    );
    expect(lines[0].kind).toBe("error");
    expect(lines[0].text).toContain("⇥");
    expect(lines[0].text).toContain("表 1");
    expect(lines[0].text).toContain("モル");
    expect(lines[0].text).toContain('v1 = col("表 1","投入量") / col("表 1","MW")');
    expect(lines[0].text).not.toContain("Invalid left hand side");
  });

  it("table[…][…] = 式 も評価せずに同じ案内にする（添字代入が黙って通らないように）", async () => {
    const tables = { "表 1": { ...stoich["表 1"], モル: { values: [] } } };
    const { lines } = await evaluateSource('table["表 1"]["モル"] = 3\ncol("表 1","モル")', tables);
    expect(lines[0].kind).toBe("error");
    expect(lines[0].text).toContain("⇥");
    // 表の列は書き換わらない（モルは空のまま）
    expect(lines[1].kind).toBe("value");
    expect(lines[1].text).toBe("[]");
  });

  it("案内に載せる右辺は長ければ切る", async () => {
    const long = "col(\"表 1\",\"投入量\") / col(\"表 1\",\"MW\") * 1000000 + 1";
    const { lines } = await evaluateSource(`col("表 1","モル") = ${long}`, stoich);
    expect(lines[0].text).toContain("…");
    expect(lines[0].text).not.toContain(long);
  });

  it("変数名でない左辺には、変数名だけが書けると案内する", async () => {
    const { lines } = await evaluateSource("3 = x");
    expect(lines[0].kind).toBe("error");
    expect(lines[0].text).not.toContain("Invalid left hand side");
    expect(lines[0].text).toContain("mol = 5 g");
  });

  it("linspace でフィット曲線を描くための等間隔の温度を作れる", async () => {
    const source = ["xs = linspace(300, 800, 6)", "sum(xs)"].join("\n");
    const { lines, exports } = await evaluateSource(source, undefined, ["xs"]);
    expect(exports.xs).toEqual(["300", "400", "500", "600", "700", "800"]);
    expect(lines[1].text).toBe("3300");
  });
});

describe("空欄のある列", () => {
  // 試薬表: TiO2 の分子量が未記入、X の等量が未記入
  const reagents = {
    試薬表: {
      分子量: { values: [197.34, null, 50], unit: "g/mol" },
      等量: { values: [1, 1, null] },
    },
  };

  it("列どうしの計算は同じ行どうしで、空欄の行だけ NaN になる", async () => {
    const { lines } = await evaluateSource('col("試薬表","分子量") * col("試薬表","等量")', reagents);
    // 以前は空欄を詰めていたので、TiO2 の行に X の分子量が掛かっていた
    expect(lines[0].text).toBe("[197.34 g / mol, NaN g / mol, NaN g / mol]");
  });

  it("添字は表の行の番号どおりに取れる（空欄で詰まらない）", async () => {
    const { lines } = await evaluateSource(
      'col("試薬表","分子量")[3]\ncol("試薬表","分子量")[1] * col("試薬表","等量")[2]',
      reagents,
    );
    expect(lines[0].text).toBe("50 g / mol");
    expect(lines[1].text).toBe("197.34 g / mol");
  });

  it("集計は空欄を飛ばす（表計算ソフトの SUM と同じ）", async () => {
    const source = [
      'sum(col("試薬表","分子量"))',
      'mean(col("試薬表","等量"))',
      'count(col("試薬表","分子量"))',
      'max(col("試薬表","分子量"))',
      "sum(2, 3)",
    ].join("\n");
    const { lines } = await evaluateSource(source, reagents);
    expect(lines.map((r) => r.text)).toEqual(["247.34 g / mol", "1", "2", "197.34 g / mol", "5"]);
  });

  it("書き戻す値は空欄の行を空のセルにする（NaN と書かない）", async () => {
    const { exports } = await evaluateSource('n = 2 mmol * col("試薬表","等量")', reagents, ["n"]);
    expect(exports.n).toEqual(["2 mmol", "2 mmol", ""]);
  });

  it("フィットは片方が空欄の行を使わない", async () => {
    const tables = {
      測定: {
        T: { values: [300, 400, 500, null, 600] },
        κ: { values: [1, null, 3, 4, 5] },
      },
    };
    const { lines } = await evaluateSource('polyfit(col("測定","T"), col("測定","κ"), 1)', tables);
    expect(lines[0].kind).toBe("value");
    expect(lines[0].detail).toContain("3");
  });
});

describe("cell で 1 つのセルを読む", () => {
  const tables = {
    試薬表: {
      MW: { values: [197.34, 79.87, null], unit: "g/mol" },
      等量: { values: [1, 1, 2] },
      量: { values: [2, 5, 1], cellUnits: ["g", "mL", ""] },
    },
  };
  const rowNames = { 試薬表: ["BaCO3", "TiO2", "X"] };
  const run = (source: string) => evaluateSource(source, tables, [], rowNames);

  it("1 列目の名前で行を引き、セル同士で計算できる", async () => {
    const { lines } = await run(
      'cell("試薬表", "BaCO3", "MW")\ncell("試薬表", "TiO2", "MW") * cell("試薬表", "X", "等量")',
    );
    expect(lines.map((r) => r.text)).toEqual(["197.34 g / mol", "159.74 g / mol"]);
  });

  it("単位の混ざった列でも、そのセル自身の単位で返す", async () => {
    const { lines } = await run('cell("試薬表", "BaCO3", "量")\ncell("試薬表", "TiO2", "量")\ncell("試薬表", "X", "量")');
    expect(lines.map((r) => r.text)).toEqual(["2 g", "5 mL", "1"]);
  });

  it("行の名前は前後の空白を無視する", async () => {
    const { lines } = await run('cell("試薬表", " TiO2 ", "等量")');
    expect(lines[0].text).toBe("1");
  });

  it("無い表・無い行・無い列・空のセルは、どれかが分かるエラーにする", async () => {
    const { lines } = await run(
      [
        'cell("無い表", "BaCO3", "MW")',
        'cell("試薬表", "SrCO3", "MW")',
        'cell("試薬表", "BaCO3", "密度")',
        'cell("試薬表", "X", "MW")',
      ].join("\n"),
    );
    expect(lines.map((r) => r.kind)).toEqual(["error", "error", "error", "error"]);
    expect(lines.map((r) => r.text)).toEqual([
      "table not found: 無い表",
      "row not found: SrCO3",
      "column not found: 密度",
      "cell is empty: 試薬表 / X / MW",
    ]);
  });

  it("同じ名前の行が 2 つあれば先の行を読む", async () => {
    const { lines } = await evaluateSource('cell("表", "A", "v")', { 表: { v: { values: [1, 2] } } }, [], {
      表: ["A", "A"],
    });
    expect(lines[0].text).toBe("1");
  });
});

describe("isCommentLine", () => {
  it("# と // をコメントと判定する", () => {
    expect(isCommentLine("# メモ")).toBe(true);
    expect(isCommentLine("  // メモ")).toBe(true);
    expect(isCommentLine("1 + 1")).toBe(false);
  });
});

describe("書き戻しで飛ばす基準行の検算", () => {
  // 小麦粉が基準（比率 100）。重さは小麦粉だけ人が書き、ほかは計算で埋める
  const tables = {
    配合: {
      比率: { values: [100, 70, 2] },
      重さ: { values: [500, null, null], unit: "g" },
    },
  };
  const rowNames = { 配合: ["小麦粉", "水", "塩"] };
  const ref = [{ name: "m", table: "配合", column: "重さ", row: "小麦粉" }];
  const run = (source: string) => evaluateSource(source, tables, ["m"], rowNames, ref);

  it("基準を再現できている式なら何も返さない（単位の換算・浮動小数の誤差は同じとみなす）", async () => {
    const same = await run('n0 = cell("配合", "小麦粉", "重さ") / cell("配合", "小麦粉", "比率")\nm = n0 * col("配合", "比率")');
    expect(same.referenceMismatches).toEqual([]);
    const inKg = await run('m = cell("配合", "小麦粉", "重さ") / 100 * col("配合", "比率") to kg');
    expect(inKg.referenceMismatches).toEqual([]);
    const float = await run('m = 0.1 * 3 / 0.3 * cell("配合", "小麦粉", "重さ") / 100 * col("配合", "比率")');
    expect(float.referenceMismatches).toEqual([]);
  });

  it("基準の行の計算値が表の値と違えば、行の名前と両方の値を返す", async () => {
    const { referenceMismatches } = await run(
      'n0 = cell("配合", "小麦粉", "重さ") / cell("配合", "小麦粉", "比率")\nm = n0 * col("配合", "比率") + 1 g',
    );
    expect(referenceMismatches).toEqual([{ name: "m", row: "小麦粉", computed: "501 g", cell: "500 g" }]);
  });

  it("次元の違う量（g と素の数・mol）は違うものとして返す", async () => {
    const { referenceMismatches } = await run('m = cell("配合", "小麦粉", "重さ") / (100 g/mol) * col("配合", "比率") / 100');
    expect(referenceMismatches.map((x) => x.row)).toEqual(["小麦粉"]);
  });

  it("単位が片方にしか無いときは表示の数値で比べる（列に単位を書かない表を誤検知しない）", async () => {
    const plain = {
      配合: { 比率: { values: [100, 70] }, 重さ: { values: [500, null] } },
    };
    const { referenceMismatches } = await evaluateSource(
      'm = 5 g * col("配合", "比率")',
      plain,
      ["m"],
      { 配合: ["小麦粉", "水"] },
      ref,
    );
    expect(referenceMismatches).toEqual([]);
  });
});

describe("式から使わせない関数", () => {
  it("単位の定義・設定の書き換え・文字列の評価・クラスは使えず、ほかの計算は変わらない", async () => {
    const source = [
      'createUnit("kg", "1 g", {override: true})',
      'config({number: "BigNumber"})',
      'evaluate("createUnit(\\"abc\\")")',
      'f = createUnit',
      'Unit',
      "1 kg to g",
      "0.1 + 0.2",
    ].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines.slice(0, 5).map((l) => l.kind)).toEqual(["error", "error", "error", "error", "error"]);
    expect(lines[5].text).toBe("1000 g");
    expect(lines[6].text).toBe("0.3");
  });
});

describe("配列を作る関数の大きさの上限", () => {
  it("大きすぎる配列は作る前に止め、ほかの行は計算を続ける", { timeout: 20_000 }, async () => {
    const source = [
      "sum(ones(1e9))",
      "x = 1:1e9",
      "zeros(1e5, 1e5)",
      "identity(1e4)",
      "size(random([1e5, 1e5]))",
      // 上限の手前の配列は作れるが、つなげて上限を超えるところで止まる
      "count(concat(ones(3e6), ones(3e6)))",
      "count(ones(3e6))",
      "1 + 1",
    ].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines.slice(0, 5).map((l) => l.kind)).toEqual(["error", "error", "error", "error", "error"]);
    expect(lines[0].text).toMatch(/ones/);
    expect(lines[5]).toMatchObject({ kind: "error" });
    expect(lines[5].text).toMatch(/concat/);
    expect(lines[6].text).toBe("3e+6");
    expect(lines[7].text).toBe("2");
  });

  it("ふだんの範囲・添字・行列は、包む前と同じ結果になる", async () => {
    const source = [
      "1:5",
      "2:2:9",
      "x = [1, 2, 3]",
      "x[2:3]",
      "mean(1:4)",
      "concat([[1], [2]], [[3], [4]], 2)",
      "identity(2)",
      "resize([1, 2], [4], 9)",
      "diag([1, 2])",
      "size(zeros(2, 3))",
    ].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines.filter((l) => l.kind !== "empty").map((l) => l.text)).toEqual([
      "[1, 2, 3, 4, 5]",
      "[2, 4, 6, 8]",
      "[1, 2, 3]",
      "[2, 3]",
      "2.5",
      "[[1, 3], [2, 4]]",
      "[[1, 0], [0, 1]]",
      "[1, 2, 9, 9]",
      "[[1, 0], [0, 2]]",
      "[2, 3]",
    ]);
  });
});

describe("行ごとの平均・合計（rowmean / rowsum）", () => {
  const tables = {
    t: {
      d1: { values: [2.79, 12.41, 10.28] },
      d2: { values: [2.81, 12.42, null] },
      d3: { values: [null, 12.42, 10.3] },
      w: { values: [1, 2, 3], unit: "g" },
    },
  };
  it("空欄を飛ばして行ごとにまとめる（Excel の AVERAGE(C3:G3) と同じ）", async () => {
    const source = [
      'rowmean(col("t","d1"), col("t","d2"), col("t","d3"))',
      'rowsum(col("t","d1"), col("t","d2"))',
      'rowmean(col("t","w"), col("t","w"))',
      'rowmean(col("t","d1"), 1)',
    ].join("\n");
    const { lines } = await evaluateSource(source, tables as never);
    expect(lines.map((l) => l.text)).toEqual([
      "[2.8, 12.416667, 10.29]",
      "[5.6, 24.83, 10.28]",
      "[1 g, 2 g, 3 g]",
      "[1.895, 6.705, 5.64]",
    ]);
  });

  it("全部が空欄の行は空欄のまま。入れ子の配列はエラー", async () => {
    const { lines } = await evaluateSource('rowmean([NaN, 1], [NaN, 3])\nrowmean([[1, 2]])', {} as never);
    expect(lines[0].text).toBe("[NaN, 2]");
    expect(lines[1].kind).toBe("error");
  });
});

describe("単位の書き間違いの案内", () => {
  it("大文字・小文字だけ違う単位の名前は、正しい単位名を案内する", async () => {
    const { lines } = await evaluateSource("r = 3 OHMS\nr2 = 3 Omega\nx = foo + 1\nr3 = 3 ohm");
    expect(lines[0]).toMatchObject({ kind: "error" });
    expect(lines[0].text).toContain("ohm");
    expect(lines[1].text).toContain("ohm");
    expect(lines[2].text).toBe("Undefined symbol foo");
    expect(lines[3].text).toBe("3 ohm");
  });
});

describe("単位の別名と記号", () => {
  it("Ohm・kOhm・Ω・℃・°C・μs を受け入れ、文字列の中は変えない", async () => {
    const source = [
      "a = 2 Ohm",
      "b = 3 kOhm to ohm",
      "c = 4 Ω",
      "d = 25 ℃ to K",
      "e = 25 °C to K",
      "f = 3 μs to s",
      'g = count(["Ω", "℃"])',
    ].join("\n");
    const { lines } = await evaluateSource(source);
    expect(lines.map((l) => l.text)).toEqual(["2 Ohm", "3000 ohm", "4 ohm", "298.15 K", "298.15 K", "3e-6 s", "2"]);
  });
});

describe("読めないときの案内", () => {
  // 名前の照合だけを見るので、列の中身は空でよい
  const column = { values: [], texts: [] } as unknown as NonNullable<Parameters<typeof evaluateSource>[1]>[string][string];
  const tables = { 秤量表: { "質量(g)": column, 物質: column } };

  it("無い表・列には、そのノートにある近い名前を添える", async () => {
    const out = await evaluateSource('a = col("秤量", "質量(g)")\nb = col("秤量表", "質量")\nc = col("まったく別", "x")', tables);
    expect(out.lines[0].text).toContain("秤量表");
    expect(out.lines[1].text).toContain("質量(g)");
    expect(out.lines[2].text).toBe("table not found: まったく別");
  });

  it("1〜2 字違いの確かめは、全部の組を見る数え方と同じ答えになる", () => {
    // 比較用の素朴な実装（全部の組を見る数え方）
    const full = (a: string[], b: string[], limit: number) => {
      let row = Array.from({ length: b.length + 1 }, (_, i) => i);
      for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) {
          next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        row = next;
      }
      return row[b.length] <= limit;
    };
    // 3 種類の字・長さ 5 までの総当たり（364 語どうし）
    let words = [""];
    const all: string[] = [];
    for (let len = 0; len <= 5; len++) {
      all.push(...words);
      words = words.flatMap((w) => ["a", "b", "c"].map((c) => w + c));
    }
    const bad: string[] = [];
    const chars = all.map((w) => [...w]);
    for (const x of chars) {
      for (const y of chars) {
        for (const limit of [0, 1, 2]) {
          if (withinEditDistance(x, y, limit) !== full(x, y, limit)) bad.push(`${x.join("")}|${y.join("")}|${limit}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    // 種を決めた乱数で、長めの並び
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20_000; i++) {
      const x = Array.from({ length: next(40) }, () => "abc"[next(3)]);
      // y は x を少し崩したもの（近い組を多く作る）
      const y = x.slice();
      for (let e = next(4); e > 0; e--) {
        const at = next(y.length + 1);
        const kind = next(3);
        if (kind === 0) y.splice(at, 0, "abc"[next(3)]);
        else if (kind === 1) y.splice(at, 1);
        else if (at < y.length) y[at] = "abc"[next(3)];
      }
      for (const limit of [1, 2]) {
        if (withinEditDistance(x, y, limit) !== full(x, y, limit)) bad.push(`${x.join("")}|${y.join("")}|${limit}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  }, 30_000);

  it("長い名前が並んでいても、候補を探して止まらない", async () => {
    // 2 万字の列が 50 本。比較用の素朴な実装では、1 本を比べるのに数秒掛かる
    const long = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`${"b".repeat(19_999)}${i}`, column]));
    const started = performance.now();
    const out = await evaluateSource(`a = col("表", "${"a".repeat(20_000)}")\nb = col("表", "abc")`, { 表: { ...long, abd: column } });
    expect(performance.now() - started).toBeLessThan(3_000);
    // 長い名前には候補を探さない。短い名前には、今までどおり近い名前を添える
    expect(out.lines[0].text).not.toContain("b".repeat(50));
    expect(out.lines[1].text).toContain("abd");
  });

  it("200 字までの名前は、今までどおり 1 字違いを拾う", async () => {
    const name = "x".repeat(199);
    const out = await evaluateSource(`a = col("表", "${name}y")`, { 表: { [`${name}z`]: column } });
    expect(out.lines[0].text).toContain(`${name}z`);
  });

  it("言い換えても元の文を残し、知らないエラーはそのまま出す", async () => {
    const out = await evaluateSource("a = [1,2][5]\nb = gcd(1.5, 2)");
    expect(out.lines[0].text).toContain("Index out of range (5 > 2)");
    expect(out.lines[0].text).not.toBe("Index out of range (5 > 2)");
    expect(out.lines[1].text).toBe("Parameters in function gcd must be integer numbers");
  });
});
