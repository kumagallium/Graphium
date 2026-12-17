// 表の見せ方の試作で使う、ZT の計算の例（値は説明用に作ったもの。実測ではない）
//
// ゼーベック係数の変数を S にすると、単位の S（ジーメンス）が隠れて σ の単位が変わるので Sb にしている。
// 2 つの装置で温度点が違う。熱拡散率を近似して、電気特性の温度で読み直してから ZT を出す

import type { TableColumnsIndex } from "../../features/table-meta/types";

export const ZT_TABLES: TableColumnsIndex = {
  "Laser Flash": {
    "温度 (K)": { values: [298, 373, 473, 573, 673] },
    "熱拡散率 (mm²/s)": { values: [1.32, 1.14, 0.98, 0.89, 0.86] },
  },
  "ZEM-1": {
    "温度 (K)": { values: [323, 423, 523, 623, 700] },
    "ゼーベック係数 (µV/K)": { values: [150, 174, 196, 211, 218] },
    "電気伝導率 (S/cm)": { values: [812, 655, 540, 468, 431] },
  },
};

export const ZT_SOURCE = [
  "# 材料の情報",
  "R = 8.314 J/(mol K)  # 気体定数",
  "M = 63 g/mol  # 1 原子あたりの平均モル質量",
  "D = 6.5 g/cm^3  # 密度",
  "Cp = 3 * R / M to J/(g K)  # 比熱（デュロン・プティ則）",
  "",
  "# Laser Flash を関数にする",
  'T_lf = col("Laser Flash","温度 (K)") * 1 K  # 温度',
  'a_lf = col("Laser Flash","熱拡散率 (mm²/s)") * 1 mm^2/s  # 熱拡散率 α',
  "fit = polyfit(T_lf, a_lf, 2)  # 熱拡散率の近似 α(T)",
  "",
  "# ZEM-1 の温度にそろえて ZT を出す",
  'T = col("ZEM-1","温度 (K)") * 1 K  # 温度',
  'Sb = col("ZEM-1","ゼーベック係数 (µV/K)") * 1 uV/K  # ゼーベック係数',
  'sigma = col("ZEM-1","電気伝導率 (S/cm)") * 1 S/cm  # 電気伝導率 σ',
  "alpha = polyval(fit, T)  # 推定した熱拡散率 α",
  "kappa = alpha * Cp * D to W/(m K)  # 熱伝導率 κ",
  "ZT = Sb^2 * sigma * T / kappa  # ZT",
].join("\n");

/**
 * 同じ計算を、3 つの計算ブロックに分けたもの。ゼーベック係数の変数を S にしてある。
 * 数の後ろの単位を先に読む決まり（protectUnits）がないと、ZT の値が違ってしまう
 */
export const ZT_BLOCKS = ZT_SOURCE.replace(/\bSb\b/g, "S")
  .split("\n\n")
  .map((text) => ({ name: text.split("\n")[0].replace(/^#\s*/, ""), source: text.split("\n").slice(1).join("\n") }));
