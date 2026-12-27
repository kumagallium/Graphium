// 当てはめ線（直線の最小二乗）と、図に添える式の文字。
//
// 当てる座標は「図の上で直線に見える座標」。対数の軸は log10 を取ってから当てる。
// 片対数・両対数の図で直線を当てると、図の上の直線と式が一致する（指数・べき乗の当てはめ）。
// 描くのは両端の 2 点だけでよい — ECharts は軸の変換を通してから点を結ぶので、
// 対数の軸でも図の上では直線になる。

import { ownTable } from "../../lib/own-table";

/**
 * 当てはめ線・目印を載せた系列の id の頭。凡例は legend.data に載せた名前だけを出すので
 * 載らない。ツールチップは id の頭で見分けて除く（誤差の系列と同じ扱い）
 */
export const FIT_SERIES_ID_PREFIX = "fit:";
export const MARK_SERIES_ID_PREFIX = "marks:";

export type LinearFit = {
  /** 傾き（当てた座標での値） */
  slope: number;
  /** 切片（当てた座標での値） */
  intercept: number;
  /** 決定係数 */
  r2: number;
  /** 当てた点の数 */
  n: number;
  /** 線を引く両端（元の座標） */
  from: [number, number];
  to: [number, number];
};

/**
 * 点の列に直線を当てる。対数の軸では 0 以下の値を除く。
 * 2 点未満・X がすべて同じ・値が有限でない → null
 */
export function fitLinear(
  points: ReadonlyArray<readonly [unknown, unknown]>,
  opts: { logX?: boolean; logY?: boolean } = {}
): LinearFit | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [rx, ry] of points) {
    if (typeof rx !== "number" || typeof ry !== "number") continue;
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) continue;
    if (opts.logX && rx <= 0) continue;
    if (opts.logY && ry <= 0) continue;
    xs.push(opts.logX ? Math.log10(rx) : rx);
    ys.push(opts.logY ? Math.log10(ry) : ry);
  }
  const n = xs.length;
  if (n < 2) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
    if (xs[i] < lo) lo = xs[i];
    if (xs[i] > hi) hi = xs[i];
  }
  if (!(sxx > 0)) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  // Y がすべて同じ（syy = 0）なら、水平線が完全に当たっている
  const r2 = syy > 0 ? (sxy * sxy) / (sxx * syy) : 1;
  const back = (v: number, log?: boolean) => (log ? 10 ** v : v);
  const at = (x: number): [number, number] => [back(x, opts.logX), back(slope * x + intercept, opts.logY)];
  if (![slope, intercept, r2].every(Number.isFinite)) return null;
  return { slope, intercept, r2, n, from: at(lo), to: at(hi) };
}

const SUPERSCRIPTS: Record<string, string> = ownTable({
  "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
});

/** 有効数字 3 桁。とても大きい・小さい値は指数で書く */
function sig3(v: number): string {
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) {
    const [m, e] = v.toExponential(2).split("e");
    const sup = String(Number(e)).replace(/[-0-9]/g, (c) => SUPERSCRIPTS[c] ?? c);
    return `${m}×10${sup}`;
  }
  return String(Number(v.toPrecision(3)));
}

/**
 * 図に添える式。対数の軸は log₁₀ を付けて書く（当てた座標そのままの式）。
 * 例: "y = 2.31x − 0.402 (R² = 0.998)"、"log₁₀y = −1.20×10⁴ x + 12.3 (R² = 0.991)"
 */
export function fitEquationText(fit: LinearFit, opts: { logX?: boolean; logY?: boolean } = {}): string {
  const x = opts.logX ? "log₁₀x" : "x";
  const y = opts.logY ? "log₁₀y" : "y";
  const slope = sig3(fit.slope);
  // 指数で書いた傾きは x と離す（"10⁴x" と読み違えないように）
  const term = slope.includes("×") ? `${slope} ${x}` : `${slope}${x}`;
  const b = sig3(Math.abs(fit.intercept));
  const tail = fit.intercept === 0 || b === "0" ? "" : fit.intercept < 0 ? ` − ${b}` : ` + ${b}`;
  const r2 = fit.r2 >= 0.9995 && fit.r2 < 1 ? fit.r2.toFixed(4) : fit.r2.toFixed(3);
  return `${y} = ${term.replace(/^-/, "−")}${tail} (R² = ${r2})`;
}
