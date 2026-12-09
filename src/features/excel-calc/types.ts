// 「Excel の計算をノートにする」の結果（素材のメニューが案内を出すのに使う）
export type ExcelToCalcResult = { ok: true } | { ok: false; reason: "noFormulas" | "failed" };
