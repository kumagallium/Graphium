// 計算ブロックで、配列を作る関数に大きさの上限を付ける
//
//   ones(1e9)・1:1e9・concat を何十行も重ねる、のような式は、値を作る途中でメモリを
//   使い切り、タブごと落ちる（Web Worker の中でも、同じ描画プロセスなので落ちる）。
//   時間で打ち切る前に落ちるので、**作る前に**要素の数を数えて止める。
//
// 設計の決め事:
// - 数えるのは「新しく配列を作る」関数だけ（ones / zeros / identity / random / randomInt /
//   range と a:b / resize / concat / kron / diag / matrixFromFunction）。表の列は表の大きさ
//   なので数えない
// - 上限は 500 万要素。23 万行のデータ表の列どうしの計算は十分に通る
// - mathjs は式の中でだけ使う版（transform: 1 始まりの添字・終わりを含む範囲）を
//   math.expression.transform に別に持つ。包むときはそちらも包む。落とすと 1:5 が
//   [1..4] になる（実測）
// - 列どうしを行と列に分けて掛け合わせる（n×1 と 1×n の演算の広がり）は、ここでは
//   数えられない。値を作る関数を通らないため。既知の限界

export const MAX_CALC_ELEMENTS = 5_000_000;

/** 上限を超えたときの例外。エンジンが利用者の言語の文に直す */
export class CalcSizeError extends Error {
  constructor(
    readonly fn: string,
    readonly max: number,
  ) {
    super(`${fn}: too many values (more than ${max})`);
    this.name = "CalcSizeError";
  }
}

type Sized = { size?: () => unknown; toArray?: () => unknown };

const isMatrix = (v: unknown): v is Sized =>
  !!v && typeof v === "object" && typeof (v as Sized).size === "function" && typeof (v as Sized).toArray === "function";

const num = (v: unknown): number => {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (v && typeof v === "object" && typeof (v as { valueOf?: unknown }).valueOf === "function") {
    const n = Number((v as { valueOf: () => unknown }).valueOf());
    if (Number.isFinite(n)) return n;
  }
  return Number.NaN;
};

/** 配列・行列の要素数（それ以外は 1） */
export function elementCount(v: unknown): number {
  if (isMatrix(v)) {
    const size = v.size!();
    const dims = Array.isArray(size) ? size : isMatrix(size) ? (size.toArray!() as unknown[]) : [];
    return dims.reduce<number>((p, d) => p * Math.max(0, num(d) || 0), 1);
  }
  if (Array.isArray(v)) {
    let n = 0;
    for (const x of v) n += Array.isArray(x) || isMatrix(x) ? elementCount(x) : 1;
    return n;
  }
  return 1;
}

/** 大きさの指定（[2, 3] や行列）から要素数を出す */
function productOf(v: unknown): number {
  const list = isMatrix(v) ? (v.toArray!() as unknown[]) : Array.isArray(v) ? v : [v];
  return list.flat(Infinity as 1).reduce<number>((p, d) => p * Math.abs(num(d)), 1);
}

const isSizeSpec = (v: unknown) => Array.isArray(v) || isMatrix(v);

/** 範囲 range(start, end, step) / "a:b:c" の要素数 */
function rangeCount(args: unknown[]): number {
  let parts: number[];
  if (typeof args[0] === "string") {
    parts = args[0].split(":").map((s) => Number(s.trim()));
    if (parts.length === 3) parts = [parts[0], parts[2], parts[1]];
  } else {
    parts = [num(args[0]), num(args[1]), args.length >= 3 && typeof args[2] !== "boolean" ? num(args[2]) : 1];
  }
  const [start, end, step = 1] = parts;
  if (![start, end, step].every(Number.isFinite) || step === 0) return 0;
  return Math.floor(Math.abs(end - start) / Math.abs(step)) + 1;
}

/** 関数ごとに、作る要素の数を前もって見積もる */
const ESTIMATES: Record<string, (args: unknown[]) => number> = {
  ones: (a) => (isSizeSpec(a[0]) ? productOf(a[0]) : productOf(a.filter((x) => typeof x !== "string"))),
  zeros: (a) => (isSizeSpec(a[0]) ? productOf(a[0]) : productOf(a.filter((x) => typeof x !== "string"))),
  identity: (a) => {
    const dims = isSizeSpec(a[0]) ? (isMatrix(a[0]) ? (a[0].toArray!() as unknown[]) : (a[0] as unknown[])) : a.filter((x) => typeof x !== "string");
    const n = dims.map(num);
    return n.length === 1 ? n[0] * n[0] : productOf(n);
  },
  random: (a) => (isSizeSpec(a[0]) ? productOf(a[0]) : 1),
  randomInt: (a) => (isSizeSpec(a[0]) ? productOf(a[0]) : 1),
  range: rangeCount,
  resize: (a) => productOf(a[1]),
  concat: (a) => a.reduce<number>((s, x) => s + (Array.isArray(x) || isMatrix(x) ? elementCount(x) : 0), 0),
  kron: (a) => elementCount(a[0]) * elementCount(a[1]),
  diag: (a) => {
    const n = elementCount(a[0]);
    return n * n;
  },
  matrixFromFunction: (a) => productOf(a[0]),
};

export const GUARDED_FUNCTIONS = Object.keys(ESTIMATES);

/** 見積もりが上限を超えたら CalcSizeError。見積もれないとき（NaN）は止めない */
export function checkCalcSize(fn: string, args: unknown[], max = MAX_CALC_ELEMENTS): void {
  const estimate = ESTIMATES[fn];
  if (!estimate) return;
  const n = estimate(args);
  if (Number.isFinite(n) ? n > max : n === Infinity) throw new CalcSizeError(fn, max);
}

type MathLike = Record<string, unknown> & {
  import: (obj: Record<string, unknown>, opts: { override: boolean }) => void;
  expression: { transform: Record<string, unknown> };
};

/** mathjs のインスタンスの、配列を作る関数を上限付きに包み直す */
export function installSizeGuards(math: MathLike, max = MAX_CALC_ELEMENTS): void {
  const wrapped: Record<string, unknown> = {};
  for (const name of GUARDED_FUNCTIONS) {
    const orig = math[name];
    if (typeof orig !== "function") continue;
    const fn = (...args: unknown[]) => {
      checkCalcSize(name, args, max);
      return (orig as (...a: unknown[]) => unknown)(...args);
    };
    const transform = math.expression.transform[name];
    if (typeof transform === "function") {
      (fn as unknown as { transform: unknown }).transform = (...args: unknown[]) => {
        checkCalcSize(name, args, max);
        return (transform as (...a: unknown[]) => unknown)(...args);
      };
    }
    wrapped[name] = fn;
  }
  math.import(wrapped, { override: true });
}
