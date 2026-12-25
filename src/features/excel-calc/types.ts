// 「Excel の計算をノートにする」の結果（素材のメニューが案内を出すのに使う）
export type ExcelToCalcResult =
  | { ok: true }
  /** trustUnreadable: 「参照しない」の印を読めず、ノートを作らなかった */
  | { ok: false; reason: "noFormulas" | "failed" | "trustUnreadable" };
