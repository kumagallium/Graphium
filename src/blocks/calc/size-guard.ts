// 計算ブロックで、配列を作る関数に大きさの上限を付ける
//
//   ones(1e9)・1:1e9・concat を何十行も重ねる、のような式は、値を作る途中でメモリを
//   使い切り、タブごと落ちる（Web Worker の中でも、同じ描画プロセスなので落ちる）。
//   時間で打ち切る前に落ちるので、**作る前に**要素の数を数えて止める。
//
// 設計の決め事:
// - 数えるのは「新しく配列を作る」所だけ（ESTIMATES の関数、配列のリテラル、map などの
//   コールバックの戻り値、値を伸ばすメソッド）。表の列は表の大きさなので数えない
// - 要素の積が 0 でも外側の配列は作られるので、各次元と途中までの積も上限に掛ける
// - 上限は 500 万要素。23 万行のデータ表の列どうしの計算は十分に通る
// - mathjs は式の中でだけ使う版（transform: 1 始まりの添字・終わりを含む範囲）を
//   math.expression.transform に別に持つ。包むときはそちらも包む。落とすと 1:5 が
//   [1..4] になる（実測）
// - 値を作る関数を通らずに大きくなる入口も、大きくなる前に数える:
//   添字への代入・resize（行列のメソッド）、添字の選び出し（同じ位置のくり返し）、
//   二項演算の広がり（n×1 と 1×n、行列の積）、文字列の添字への代入と連結。
//   repeat / padStart / padEnd はエンジンが呼ばせない
// - 文字列と配列のメソッドは、許可の一覧にある名前だけを呼べる
// - 二項演算は式から呼ぶ名前の側で数える（mathjs の内部の要素ごとの呼び出しは遅くしない）
// - 表示の文を作る前に、値の中の要素数と総文字数を数える

import { ownGet, ownSet, ownTable } from "../../lib/own-table";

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

/** 大きさ（次元ごと）から、作る配列の数の目安を出す（各次元と、途中までの積の最大） */
function peak(dims: number[]): number {
  let product = 1;
  let max = dims.length === 0 ? 1 : 0;
  for (const d of dims) {
    product *= d;
    max = Math.max(max, d, product);
  }
  return max;
}

const isPlain = (v: unknown): v is object => !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

/** 素のオブジェクトの中身。読むと作られる欄（表の列）は、作らずに飛ばす */
const dataEntries = (v: object): [string, unknown][] =>
  Object.entries(Object.getOwnPropertyDescriptors(v)).flatMap(([key, d]) => (d.enumerable && "value" in d ? [[key, d.value] as [string, unknown]] : []));

/**
 * 値の中の要素数と総文字数。要素数が nodeLimit を、文字数が max を超えた所でやめる
 * （同じ中身の参照は、そのつど数える）。要素数は、入れ物（配列・行列・オブジェクト）も 1 つと数える
 */
function measure(value: unknown, max: number, nodeLimit = max): { nodes: number; chars: number } {
  const total = { nodes: 0, chars: 0 };
  const walk = (v: unknown) => {
    if (total.nodes > nodeLimit || total.chars > max) return;
    total.nodes++;
    if (typeof v === "string") total.chars += v.length;
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (isMatrix(v)) walk(v.toArray!());
    else if (isPlain(v))
      for (const [key, x] of dataEntries(v)) {
        total.chars += key.length;
        walk(x);
      }
  };
  walk(value);
  return total;
}

/** 表示の文を作ってよい大きさか。入れ子が自分自身を含むものは作れないので false */
export function fitsDisplay(value: unknown, max = MAX_CALC_ELEMENTS): boolean {
  try {
    // いちばん外側の入れ物（行列なら、行列とその中の配列）は数に入れない。
    // 作れる大きさ（要素が max 個）の配列・行列は、そのまま表示できる
    const outer = isMatrix(value) ? 2 : 1;
    const { nodes, chars } = measure(value, max, max + outer);
    return nodes <= max + outer && chars <= max;
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
}

/** BigNumber を指数を使わずに書いたときの桁数の合計 */
function bigDigits(value: unknown, max: number): number {
  let total = 0;
  const walk = (v: unknown) => {
    if (total > max || !v || typeof v !== "object") return;
    const big = v as { isBigNumber?: unknown; e?: unknown };
    if (big.isBigNumber === true) total += Math.abs(num(big.e)) || 0;
    else if (isUnit(v)) walk(v.value);
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (isMatrix(v)) walk(v.toArray!());
    else if (isPlain(v)) for (const [, x] of dataEntries(v)) walk(x);
  };
  walk(value);
  return total;
}

/** 値が持つ要素の数。空の配列も 1 つと数える。budget を超えた所でやめる */
function cellCount(v: unknown, budget = MAX_CALC_ELEMENTS): number {
  if (isMatrix(v)) {
    const size = v.size!();
    const dims = Array.isArray(size) ? size : isMatrix(size) ? (size.toArray!() as unknown[]) : [];
    return peak(dims.map(num));
  }
  const list = Array.isArray(v) ? v : isPlain(v) ? dataEntries(v).map(([, x]) => x) : null;
  if (!list) return 1;
  let n = 0;
  for (const x of list) {
    n += cellCount(x, budget - n);
    if (n > budget) break;
  }
  return Math.max(n, 1);
}

const cellSum = (values: unknown[], budget = MAX_CALC_ELEMENTS) =>
  values.reduce<number>((s, x) => (s > budget ? s : s + cellCount(x, budget - s)), 0);

/** 大きさの指定（[2, 3] や行列）から要素数を出す */
function productOf(v: unknown): number {
  const list = isMatrix(v) ? (v.toArray!() as unknown[]) : Array.isArray(v) ? v : [v];
  return peak(list.flat(Infinity as 1).map((d) => Math.abs(num(d))));
}

const isSizeSpec = (v: unknown) => Array.isArray(v) || isMatrix(v);

type UnitLike = { isUnit: true; value: unknown };
const isUnit = (v: unknown): v is UnitLike => !!v && typeof v === "object" && (v as UnitLike).isUnit === true;

/** 範囲 range(start, end, step) / "a:b:c" の要素数 */
function rangeCount(args: unknown[]): number {
  let parts: number[];
  const withUnit = args.slice(0, 3).some(isUnit);
  if (typeof args[0] === "string") {
    parts = args[0].split(":").map((s) => Number(s.trim()));
    if (parts.length === 3) parts = [parts[0], parts[2], parts[1]];
  } else {
    // 単位つきの量は、基準の単位の数で数える（作る側も同じ数を足していく）
    const magnitude = (v: unknown) => (isUnit(v) ? num(v.value ?? Number.NaN) : num(v));
    parts = [magnitude(args[0]), magnitude(args[1]), args.length >= 3 && typeof args[2] !== "boolean" ? magnitude(args[2]) : 1];
  }
  const [start, end, step = 1] = parts;
  // 値の無い単位（m だけ）・終わりの無い呼び出しは作れないので、mathjs のエラーに任せる
  if (args.slice(0, 3).some((a) => isUnit(a) && a.value === null)) return 0;
  if (typeof args[0] !== "string" && args.length < 2) return 0;
  // 単位つきなのに数えられないものは断る
  if (![start, end, step].every(Number.isFinite)) return withUnit ? Infinity : 0;
  if (step === 0) return 0;
  const count = Math.floor(Math.abs(end - start) / Math.abs(step)) + 1;
  // 足しても値が進まない桁では、作る側が終わらない
  if (count > 1 && (start + step === start || end - step === end)) return Infinity;
  return count;
}

/** 表示の桁数（format / print の指定） */
function precisionOf(option: unknown): number {
  if (typeof option === "number") return option;
  const precision = option && typeof option === "object" ? (option as { precision?: unknown }).precision : undefined;
  return precision === undefined ? 0 : num(precision);
}

/** 指数を使わずに書く指定か */
function writesAllDigits(option: unknown): boolean {
  if (!option || typeof option !== "object") return false;
  const { notation, lowerExp, upperExp } = option as { notation?: unknown; lowerExp?: unknown; upperExp?: unknown };
  return ["fixed", "bin", "oct", "hex"].includes(notation as string) || lowerExp !== undefined || upperExp !== undefined;
}

/** 書いた文の長さの目安。桁数は 100 まで値の数に比例するだけなので数えない */
const formatLength = (value: unknown, option: unknown) => {
  if (!fitsDisplay(value)) return Infinity;
  const precision = precisionOf(option);
  // 2 進は 1 桁が約 4 文字になる
  const digits = writesAllDigits(option) ? bigDigits(value, MAX_CALC_ELEMENTS) * 4 : 0;
  return digits + (precision > 100 ? precision * cellCount(value) : 0);
};

/** 関数ごとに、作る要素の数を前もって見積もる */
const ESTIMATES: Record<string, (args: unknown[]) => number> = ownTable({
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
  reshape: (a) => productOf(a[1]),
  concat: (a) =>
    a.reduce<number>((s, x) => s + (typeof x === "string" ? x.length : Array.isArray(x) || isMatrix(x) ? cellCount(x) : 0), 0),
  setCartesian: (a) => elementCount(a[0]) * elementCount(a[1]),
  setPowerset: (a) => 2 ** elementCount(a[0]),
  kron: (a) => elementCount(a[0]) * elementCount(a[1]),
  diag: (a) => {
    const n = elementCount(a[0]);
    return n * n;
  },
  matrixFromFunction: (a) => productOf(a[0]),
  matrixFromColumns: (a) => cellSum(a),
  matrixFromRows: (a) => cellSum(a),
  pickRandom: (a) => Math.max(0, ...a.slice(1).map((x) => (isSizeSpec(x) ? 0 : precisionOrCount(x)))),
  // 結果の 2 本と途中の 2 本を作り、複素数は数より大きい
  freqz: (a) => (typeof a[2] === "number" ? a[2] * 4 : 0),
  // 2 番目が 2 以上の整数なら、その数だけ分位点を作る
  quantileSeq: (a) => (typeof a[1] === "number" && Number.isInteger(a[1]) && a[1] > 1 ? a[1] : 0),
  format: (a) => formatLength(a[0], a[1]),
  print: (a) => formatLength(a[1], a[2]),
  bin: (a) => bigDigits(a[0], MAX_CALC_ELEMENTS) * 4,
  oct: (a) => bigDigits(a[0], MAX_CALC_ELEMENTS) * 4,
  hex: (a) => bigDigits(a[0], MAX_CALC_ELEMENTS) * 4,
  // 大きさは呼ぶ前に決まらないので、コールバックが返した数で数える
  solveODE: () => 0,
});

/** pickRandom の個数の指定（数か { number }） */
function precisionOrCount(v: unknown): number {
  if (typeof v === "number") return v;
  const count = v && typeof v === "object" ? (v as { number?: unknown }).number : undefined;
  return typeof count === "number" ? count : 0;
}

export const GUARDED_FUNCTIONS = Object.keys(ESTIMATES);

/** 見積もりが上限を超えたら CalcSizeError。見積もれないとき（NaN）は止めない */
export function checkCalcSize(fn: string, args: unknown[], max = MAX_CALC_ELEMENTS): void {
  const estimate = ESTIMATES[fn];
  if (!estimate) return;
  const n = estimate(args);
  if (Number.isFinite(n) ? n > max : n === Infinity) throw new CalcSizeError(fn, max);
}

type MathLike = Record<string, unknown> & {
  typed: Typed;
  import: (obj: Record<string, unknown>, opts: { override: boolean }) => void;
  expression: { transform: Record<string, unknown>; mathWithTransform: Record<string, unknown> };
};

/** 型の無い関数として包むもの（大きさの指定だけを受ける関数） */
const PLAIN_WRAPPED = new Set([
  "ones", "zeros", "identity", "random", "randomInt", "range", "resize", "concat", "kron", "diag", "matrixFromFunction",
]);

/** mathjs のインスタンスの、配列を作る関数を上限付きに包み直す */
export function installSizeGuards(math: MathLike, max = MAX_CALC_ELEMENTS): void {
  const wrapped: Record<string, unknown> = {};
  const transforms = new Map<string, Fn>();
  for (const name of GUARDED_FUNCTIONS) {
    const orig = ownGet(math, name);
    if (typeof orig !== "function") continue;
    // コールバックが配列を返すと、大きさの指定より大きくなる
    const prepare = (args: unknown[]) => {
      if (name !== "matrixFromFunction" && name !== "solveODE") return args;
      // solveODE は 1 手につき何度も呼ぶので、そのぶん多く許す
      const count = resultCounter(name, max, name === "solveODE" ? 4 : 1);
      return args.map((a) => (typeof a === "function" ? countedFunction(math.typed, a as Fn, count) : a));
    };
    const fn = (...args: unknown[]) => {
      checkCalcSize(name, args, max);
      return (orig as (...a: unknown[]) => unknown)(...prepare(args));
    };
    // 型つきの関数は型つきのまま包む。コールバックに渡したときの呼ばれ方（引数の数）を変えないため
    if (!PLAIN_WRAPPED.has(name) && math.typed.isTypedFunction(orig)) {
      const { signatures } = orig as unknown as { signatures: Record<string, Fn> };
      const typedFn = math.typed(
        name,
        Object.fromEntries(
          Object.entries(signatures).map(([key, impl]) => [
            key,
            (...args: unknown[]) => {
              checkCalcSize(name, args, max);
              return impl(...prepare(args));
            },
          ]),
        ),
      );
      const own = ownGet(math.expression.transform, name);
      // 型つきの関数は、import に付けた transform が引き継がれないので、後で直接置く
      if (typeof own === "function") {
        transforms.set(name, (...args: unknown[]) => {
          checkCalcSize(name, args, max);
          return (own as Fn)(...args);
        });
      }
      ownSet(wrapped, name, typedFn);
      continue;
    }
    const transform = ownGet(math.expression.transform, name);
    if (typeof transform === "function") {
      (fn as unknown as { transform: unknown }).transform = (...args: unknown[]) => {
        checkCalcSize(name, args, max);
        return (transform as (...a: unknown[]) => unknown)(...args);
      };
    }
    ownSet(wrapped, name, fn);
  }
  math.import(wrapped, { override: true });
  for (const [name, transform] of transforms) {
    ownSet(math.expression.transform, name, transform);
    ownSet(math.expression.mathWithTransform, name, transform);
  }
}

// ── コールバックの戻り値 ──────────────────────────

type Typed = {
  (name: string, signatures: Record<string, Fn>): Fn;
  isTypedFunction: (v: unknown) => boolean;
};

/** 戻り値の要素数（配列・行列・オブジェクト）と文字数を積み上げて数える。数の戻り値は、入力の大きさを超えない */
function resultCounter(fn: string, max: number, times = 1): (value: unknown) => unknown {
  let total = 0;
  let chars = 0;
  const allowed = max * times;
  return (value) => {
    if (Array.isArray(value) || isMatrix(value) || isPlain(value)) total += cellCount(value, allowed - total);
    if (typeof value === "string") chars += value.length;
    else if (Array.isArray(value) || isPlain(value)) chars += measure(value, allowed - chars).chars;
    if (total > allowed || chars > allowed) throw new CalcSizeError(fn, max);
    return value;
  };
}

/** 戻り値を数える版の関数。mathjs は引数の形を見て呼び方を変えるので、同じ形にする */
function countedFunction(typed: Typed, fn: Fn, count: (value: unknown) => unknown): Fn {
  if (typed.isTypedFunction(fn)) {
    const { name, signatures } = fn as unknown as { name: string; signatures: Record<string, Fn> };
    return typed(
      name,
      Object.fromEntries(Object.entries(signatures).map(([key, impl]) => [key, (...args: unknown[]) => count(impl(...args))])),
    );
  }
  if ((fn as { rawArgs?: boolean }).rawArgs) return fn;
  const counted = function (this: unknown, ...args: unknown[]) {
    return count(fn.apply(this, args));
  };
  Object.defineProperty(counted, "length", { value: fn.length });
  counted.toString = () => String(fn);
  return counted;
}

/**
 * 式の map は、引数を構文のまま受け取って自分で評価する。評価した値を順に見て、
 * 配列どうしの広がりと、コールバックの戻り値の合計を数える
 */
function guardMapFactory(factory: Factory, max: number): Factory {
  type Node = { compile: () => { evaluate: (scope: unknown) => unknown } };
  const create = (scope: unknown) =>
    new Proxy(factory(scope), {
      apply(target, self, [nodes, ...rest]) {
        const list = nodes as Node[];
        if (list.length < 2) return Reflect.apply(target, self, [nodes, ...rest]);
        const typed = (scope as { typed: Typed }).typed;
        const count = resultCounter("map", max);
        const values: unknown[] = [];
        const watched = list.map(
          (node, i) =>
            new Proxy(node, {
              get(original, key) {
                if (key !== "compile") return Reflect.get(original, key);
                return () => {
                  const code = original.compile();
                  return {
                    evaluate: (s: unknown) => {
                      const value = code.evaluate(s);
                      if (i < list.length - 1) {
                        values.push(value);
                        checkCombined("map", values, broadcastShape, max);
                        return value;
                      }
                      return typeof value === "function" ? countedFunction(typed, value as Fn, count) : count(value);
                    },
                  };
                };
              },
            }),
        );
        return Reflect.apply(target, self, [watched, ...rest]);
      },
    });
  return Object.assign(create, factory) as Factory;
}

/** mapSlices は値を受け取るので、コールバックを差し替えるだけでよい */
function guardSlicesFactory(factory: Factory, max: number): Factory {
  const create = (scope: unknown) =>
    new Proxy(factory(scope), {
      apply(target, self, args) {
        const typed = (scope as { typed: Typed }).typed;
        const given = (args as unknown[]).map((a) =>
          typeof a === "function" ? countedFunction(typed, a as Fn, resultCounter("mapSlices", max)) : a,
        );
        return Reflect.apply(target, self, given);
      },
    });
  return Object.assign(create, factory) as Factory;
}

// ── 値が持つメソッド ──────────────────────────────

/** 文字にしたときの長さの目安。budget を超えた所でやめる */
function textLength(v: unknown, budget: number): number {
  if (typeof v === "string") return v.length;
  if (isMatrix(v)) return textLength(v.toArray!(), budget);
  if (!Array.isArray(v)) return String(v).length;
  let n = 0;
  for (const x of v) {
    n += textLength(x, budget - n) + 1;
    if (n > budget) break;
  }
  return n;
}

/** flat(depth) の結果の要素数 */
function flatCount(list: unknown[], depth: number, budget: number): number {
  let n = 0;
  for (const x of list) {
    n += depth >= 1 && Array.isArray(x) ? flatCount(x, depth - 1, budget - n) : 1;
    if (n > budget) break;
  }
  return n;
}

type MethodGuard = (target: unknown, args: unknown[], max: number, typed: Typed) => unknown[];

const limit = (fn: string, size: number, max: number) => {
  if (size > max) throw new CalcSizeError(fn, max);
};

/** 文字列の置き換え。置き換えた後の長さを先に数える */
const replaceGuard =
  (fn: "replace" | "replaceAll"): MethodGuard =>
  (target, args, max) => {
    if (typeof target !== "string") return args;
    const [pattern, replacement, ...rest] = args;
    if (typeof replacement === "function") {
      let total = target.length;
      const counted = (...a: unknown[]) => {
        const out = (replacement as Fn)(...a);
        total += textLength(out, max - total);
        limit(fn, total, max);
        return out;
      };
      return [pattern, counted, ...rest];
    }
    limit(fn, textLength(replacement, max), max);
    const search = String(pattern);
    const text = String(replacement);
    let hits = 0;
    if (fn === "replace") hits = target.includes(search) ? 1 : 0;
    else if (search === "") hits = target.length + 1;
    else for (let at = target.indexOf(search); at >= 0; at = target.indexOf(search, at + search.length)) hits++;
    // `$` は前後の文字を差し込むことがあるので、多めに数える
    const inserted = text.split("$").length - 1;
    limit(fn, target.length + hits * (text.length + inserted * target.length - (inserted ? 0 : search.length)), max);
    return args;
  };

/**
 * 中身まで数えた配列の量。同じ配列へ続けて足すあいだだけ使う（足すたびに全部を数え直すと、
 * 回数の 2 乗の時間になる）。ほかのメソッドで触った配列・長さの合わない配列は数え直す。
 * 中の配列をあとから伸ばした分は入らない（その配列自身の上限で止まる）
 */
const countedCells = new WeakMap<unknown[], { length: number; cells: number }>();

const forgetCells = (target: unknown) => {
  if (Array.isArray(target)) countedCells.delete(target);
};

/** 配列に足すメソッド。配列を足すときは、中身まで数える */
const insertGuard =
  (fn: string, from: number): MethodGuard =>
  (target, args, max) => {
    if (!Array.isArray(target)) return args;
    const items = args.slice(from);
    const known = countedCells.get(target);
    const remembered = known !== undefined && known.length === target.length ? known.cells : undefined;
    countedCells.delete(target);
    const nested = items.some((x) => Array.isArray(x) || isMatrix(x));
    let cells = remembered;
    let added = items.length;
    if (nested) {
      added = cellSum(items, max);
      cells ??= cellCount(target, max);
      // 覚えた量は、中の配列をあとから縮めると多すぎることがある。断る前に数え直す
      if (remembered !== undefined && cells + added > max) cells = cellCount(target, max);
      limit(fn, cells + added, max);
    } else limit(fn, target.length + items.length, max);
    if (cells === undefined) return args;
    // 足すだけの呼び出しのあとは、足した分を加えて覚える。消すこともある splice は覚えない
    if (fn === "toSpliced") countedCells.set(target, { length: target.length, cells });
    else if (fn !== "splice" || args[1] === 0) countedCells.set(target, { length: target.length + items.length, cells: cells + added });
    return args;
  };

/** 分けた数を先に数える */
const splitGuard: MethodGuard = (target, args, max) => {
  if (typeof target !== "string" || args[0] === undefined) return args;
  const separator = String(args[0]);
  let count = separator === "" ? target.length : 1;
  if (separator !== "") for (let at = target.indexOf(separator); at >= 0 && count <= max; at = target.indexOf(separator, at + separator.length)) count++;
  limit("split", args[1] === undefined ? count : Math.min(count, num(args[1]) >>> 0), max);
  return args;
};

/** 全部の中身を文にするメソッド。分数の小数表示は、指定した桁まで伸びる */
const textGuard =
  (fn: string): MethodGuard =>
  (target, args, max) => {
    if ((target as { isFraction?: unknown }).isFraction === true) limit(fn, num(args[0] ?? 0), max);
    else if (typeof target !== "string" && !fitsDisplay(target, max)) throw new CalcSizeError(fn, max);
    return args;
  };

/** BigNumber を文にするメソッド。指数が大きいと、引数が無くても長い文になる */
const digitsGuard =
  (fn: string, perDigit: number): MethodGuard =>
  (target, args, max) => {
    const exponent = bigDigits(target, max);
    const asked = args[0] === undefined ? 0 : num(args[0]);
    // toFixed は整数部も全部書く。ほかは桁数の指定があれば、その長さで済む
    limit(fn, fn === "toFixed" ? exponent + asked : args[0] === undefined ? exponent * perDigit : asked, max);
    return args;
  };

/** 式から呼べる文字列と配列のメソッド。一覧に無いもの（タグで包んで伸ばすものなど）は断る */
const ALLOWED_METHODS = {
  string: new Set([
    "at", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "includes", "indexOf", "lastIndexOf",
    "localeCompare", "match", "replace", "replaceAll", "search", "slice", "split", "startsWith", "substr",
    "substring", "toLocaleLowerCase", "toLocaleString", "toLocaleUpperCase", "toLowerCase", "toString",
    "toUpperCase", "trim", "trimEnd", "trimLeft", "trimRight", "trimStart", "valueOf",
    "isWellFormed", "toWellFormed",
  ]),
  array: new Set([
    "at", "concat", "copyWithin", "entries", "every", "fill", "filter", "find", "findIndex", "findLast",
    "findLastIndex", "flat", "flatMap", "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map",
    "pop", "push", "reduce", "reduceRight", "reverse", "shift", "slice", "some", "sort", "splice",
    "toLocaleString", "toReversed", "toSorted", "toSpliced", "toString", "unshift", "valueOf", "values", "with",
  ]),
};

function checkAllowedMethod(target: unknown, name: string): void {
  const allowed = typeof target === "string" ? ALLOWED_METHODS.string : Array.isArray(target) ? ALLOWED_METHODS.array : null;
  if (allowed && !allowed.has(name)) throw new Error(`No access to method "${name}"`);
}

/** 覚えた量を自分で更新するメソッド（insertGuard） */
const INSERT_METHODS = new Set(["push", "unshift", "splice", "toSpliced"]);

/** 結果が元より大きくなりうるメソッド。呼ぶ前に、結果の大きさを数える */
const METHOD_GUARDS: Record<string, MethodGuard> = ownTable({
  replace: replaceGuard("replace"),
  replaceAll: replaceGuard("replaceAll"),
  concat: (target, args, max) => {
    if (typeof target === "string") limit("concat", target.length + textLength(args, max), max);
    else if (Array.isArray(target)) limit("concat", cellCount(target, max) + cellSum(args, max), max);
    return args;
  },
  join: (target, args, max) => {
    if (!Array.isArray(target)) return args;
    const separator = args[0] === undefined ? 1 : textLength(args[0], max);
    limit("join", separator * Math.max(0, target.length - 1) + textLength(target, max) - target.length, max);
    return args;
  },
  flat: (target, args, max) => {
    if (Array.isArray(target)) limit("flat", flatCount(target, args[0] === undefined ? 1 : num(args[0]), max), max);
    return args;
  },
  flatMap: (_target, args, max, typed) => {
    const count = resultCounter("flatMap", max);
    return args.map((a) => (typeof a === "function" ? countedFunction(typed, a as Fn, count) : a));
  },
  map: (_target, args, max, typed) => {
    const count = resultCounter("map", max);
    return args.map((a) => (typeof a === "function" ? countedFunction(typed, a as Fn, count) : a));
  },
  push: insertGuard("push", 0),
  unshift: insertGuard("unshift", 0),
  splice: insertGuard("splice", 2),
  toSpliced: insertGuard("toSpliced", 2),
  create: (_target, args, max) => {
    limit("create", cellCount(args[0], max), max);
    return args;
  },
  reshape: (_target, args, max) => {
    limit("reshape", productOf(args[0]), max);
    return args;
  },
  format: (target, args, max) => {
    limit("format", formatLength(target, args[0]), max);
    return args;
  },
  split: splitGuard,
  toString: textGuard("toString"),
  toLocaleString: textGuard("toLocaleString"),
  toFixed: digitsGuard("toFixed", 1),
  toExponential: digitsGuard("toExponential", 0),
  toPrecision: digitsGuard("toPrecision", 0),
  toBinary: digitsGuard("toBinary", 4),
  toHexadecimal: digitsGuard("toHexadecimal", 4),
  toOctal: digitsGuard("toOctal", 4),
} satisfies Record<string, MethodGuard> as Record<string, MethodGuard>);

type Evaluate = (scope: unknown, args: unknown, context: unknown) => unknown;
type CompileNode = { _compile: (math: unknown, argNames: unknown) => Evaluate };
type CallNode = CompileNode & {
  fn: {
    isAccessorNode?: boolean;
    optionalChaining?: boolean;
    object: CompileNode;
    index: { isObjectProperty: () => boolean; getObjectProperty: () => string };
  };
  args: CompileNode[];
  optional?: boolean;
};

/** mathjs がメソッドを引くときと同じ断り方で、メソッドを取り出す */
function methodOf(target: unknown, name: string): Fn {
  const method = target === null || target === undefined ? undefined : (target as Record<string, unknown>)[name];
  if (typeof method !== "function" || (Object.prototype.hasOwnProperty.call(target, name) && name in (Object.getPrototypeOf(target) ?? {}))) {
    throw new Error(`No access to method "${name}"`);
  }
  return method as Fn;
}

/**
 * 式のメソッド呼び出しは、mathjs の関数を通らない。呼び出しの組み立てを差し替えて、
 * 呼べる名前を確かめ、引数の大きさを数えてから呼ぶ。クラスは mathjs のインスタンスごと。
 * 対象と引数の組み立ては 1 回だけにする（2 回組み立てると、連ねた呼び出しで倍々に増える）
 */
function guardMethodCalls(math: { FunctionNode: { prototype: CompileNode }; typed: Typed }, max: number): void {
  const proto = math.FunctionNode.prototype;
  const compile = proto._compile;
  proto._compile = function (this: CallNode, namespace: unknown, argNames: unknown): Evaluate {
    const { fn } = this;
    const name = fn.isAccessorNode && fn.index.isObjectProperty() ? fn.index.getObjectProperty() : null;
    if (name === null) return compile.call(this, namespace, argNames);
    const guard = ownGet(METHOD_GUARDS, name);
    const optional = this.optional || fn.optionalChaining;
    if (!guard) {
      // 呼び出し方と断り方は mathjs のまま。対象の値を受け取る所で、名前だけを確かめる
      const object: CompileNode = {
        _compile: (m, a) => {
          const evaluate = fn.object._compile(m, a);
          return (scope, args, context) => {
            const target = evaluate(scope, args, context);
            // ?. で対象にその名前が無いときは、mathjs が空の値を返す
            if (optional && (target === null || target === undefined || (target as Record<string, unknown>)[name] === undefined)) return target;
            checkAllowedMethod(target, name);
            forgetCells(target);
            return target;
          };
        },
      };
      const checked = Object.create(this, { fn: { value: Object.create(fn, { object: { value: object } }) } }) as CallNode;
      return compile.call(checked, namespace, argNames);
    }
    const evalTarget = fn.object._compile(namespace, argNames);
    const evalArgs = this.args.map((a) => a._compile(namespace, argNames));
    // 引数を構文のまま受け取るメソッドだけが使う。要るときに組み立てる。
    // 対象は評価済みの値を渡す（評価し直すと、連ねた呼び出しで倍々に増える）
    let pending: unknown;
    let plain: Evaluate | undefined;
    const given: CompileNode = { _compile: () => () => pending };
    return (scope, args, context) => {
      const target = evalTarget(scope, args, context);
      if (optional && (target === null || target === undefined || (target as Record<string, unknown>)[name] === undefined)) {
        return undefined;
      }
      const method = methodOf(target, name);
      checkAllowedMethod(target, name);
      if (!INSERT_METHODS.has(name)) forgetCells(target);
      if ((method as { rawArgs?: boolean }).rawArgs) {
        plain ??= compile.call(Object.create(this, { fn: { value: Object.create(fn, { object: { value: given } }) } }) as CallNode, namespace, argNames);
        pending = target;
        try {
          return plain(scope, args, context);
        } finally {
          pending = undefined;
        }
      }
      const values = evalArgs.map((evaluate) => evaluate(scope, args, context));
      return method.apply(target, guard(target, values, max, math.typed));
    };
  };
}

/**
 * 配列の length への代入は、大きさの守りを通らずに配列を伸ばせる。上限を超える値は断る
 */
function guardLengthAssignment(math: { AssignmentNode: { prototype: CompileNode } }, max: number): void {
  type AssignNode = CompileNode & { object: CompileNode; value: CompileNode; index?: { isObjectProperty: () => boolean; getObjectProperty: () => string } | null };
  const proto = math.AssignmentNode.prototype;
  const compile = proto._compile;
  proto._compile = function (this: AssignNode, namespace: unknown, argNames: unknown): Evaluate {
    if (!this.index?.isObjectProperty() || this.index.getObjectProperty() !== "length") return compile.call(this, namespace, argNames);
    const object: CompileNode = {
      _compile: (m, a) => {
        const evaluate = this.object._compile(m, a);
        return (scope, args, context) => {
          const target = evaluate(scope, args, context);
          if (!Array.isArray(target)) return target;
          // 代わりの受け皿。数にするのは 1 回だけにして、その数をそのまま入れる
          return Object.defineProperty({}, "length", {
            set: (value: unknown) => {
              const length = Number(value);
              limit("length", length, max);
              forgetCells(target);
              target.length = length;
            },
          });
        };
      },
    };
    return compile.call(Object.create(this, { object: { value: object } }) as AssignNode, namespace, argNames);
  };
}

// ── 配列のリテラルと compare ─────────────────────────

/** 配列のリテラルが作る行列の大きさを、中身の合計で数える */
function guardArrayLiterals(math: { ArrayNode: { prototype: CompileNode } }, max: number): void {
  const proto = math.ArrayNode.prototype;
  const compile = proto._compile;
  proto._compile = function (this: CompileNode, namespace: unknown, argNames: unknown): Evaluate {
    // ArrayNode は組み立てのときに matrix を取り出す。その間だけ、数える版に差し替える
    const space = namespace as { matrix: Fn };
    const matrix = space.matrix;
    space.matrix = (...args: unknown[]) => {
      if (Array.isArray(args[0])) limit("matrix", cellSum(args[0], max), max);
      return matrix(...args);
    };
    try {
      return compile.call(this, namespace, argNames);
    } finally {
      space.matrix = matrix;
    }
  };
}

/**
 * 二項演算の広がりを、結果の大きさで断る。add や compare は行列の解法・median などが要素ごとに
 * 呼ぶので、関数そのものは包まない（大きな行列・列で遅くなる）。式から呼ぶ名前の側だけを差し替える。
 * 引数を構文のまま受け取る版（and / or など）は guardRawFactory が数える
 */
function guardExpressionOperators(math: { expression: { mathWithTransform: Record<string, unknown> } }, max: number): void {
  const space = math.expression.mathWithTransform;
  for (const name of [...ELEMENTWISE, "multiply", "compare"]) {
    const fn = ownGet(space, name) as (Fn & { rawArgs?: boolean }) | undefined;
    if (typeof fn !== "function" || fn.rawArgs) continue;
    ownSet(space, name, new Proxy(fn, {
      apply(target, self, args) {
        if (name === "multiply") checkCombined(name, args, productShape, max, multipliable);
        else checkCombined(name, args, broadcastShape, max);
        return Reflect.apply(target, self, args);
      },
    }));
  }
}

/** 式の組み立てと呼び出しに掛ける守り（配列のリテラル・メソッド・length への代入・二項演算） */
export function guardExpressions(math: object, max = MAX_CALC_ELEMENTS): void {
  guardMethodCalls(math as Parameters<typeof guardMethodCalls>[0], max);
  guardLengthAssignment(math as Parameters<typeof guardLengthAssignment>[0], max);
  guardArrayLiterals(math as Parameters<typeof guardArrayLiterals>[0], max);
  guardExpressionOperators(math as Parameters<typeof guardExpressionOperators>[0], max);
}

// ── 結果が引数より大きくなる入口 ───────────────────────

/** 行列・配列の大きさ（次元ごと）。それ以外は null */
function shapeOf(v: unknown): number[] | null {
  if (v && typeof v === "object" && (v as { isMatrix?: unknown }).isMatrix === true && isMatrix(v)) {
    const size = v.size!();
    return Array.isArray(size) ? size.map(num) : null;
  }
  if (!Array.isArray(v)) return null;
  const first = v.length > 0 ? shapeOf(v[0]) : null;
  return first ? [v.length, ...first] : [v.length];
}

/** 要素ごとの演算ができる形か（後ろの次元が、等しいか 1） */
function compatible(a: number[], b: number[]): boolean {
  const rank = Math.min(a.length, b.length);
  for (let i = 1; i <= rank; i++) {
    const x = a[a.length - i];
    const y = b[b.length - i];
    if (x !== y && x !== 1 && y !== 1) return false;
  }
  return true;
}

/** 行列の積ができる形か */
const multipliable = (a: number[], b: number[]) => a[a.length - 1] === b[0];

/** 要素ごとの演算の結果の大きさ（後ろの次元からそろえ、大きいほう） */
function broadcastShape(a: number[], b: number[]): number[] {
  const rank = Math.max(a.length, b.length);
  return Array.from({ length: rank }, (_, i) => Math.max(a[a.length - rank + i] ?? 1, b[b.length - rank + i] ?? 1));
}

/** 行列の積の結果の大きさ（1 次元は、左なら 1 行・右なら 1 列） */
function productShape(a: number[], b: number[]): number[] {
  return [...(a.length > 1 ? [a[0]] : []), ...(b.length > 1 ? [b[b.length - 1]] : [])];
}

/** 引数を順に組み合わせた結果が上限を超えるなら CalcSizeError。行列どうしでなければ止めない */
function checkCombined(
  fn: string,
  args: unknown[],
  combine: (a: number[], b: number[]) => number[],
  max: number,
  fits: (a: number[], b: number[]) => boolean = compatible,
): void {
  let shape: number[] | null = null;
  for (const arg of args) {
    const next = shapeOf(arg);
    if (!next) continue;
    if (shape) {
      if (!fits(shape, next)) return;
      shape = combine(shape, next);
      if (peak(shape) > max) throw new CalcSizeError(fn, max);
    } else shape = next;
  }
}

/**
 * and / or などは、式の中では引数を自分で評価して、別に持つ演算を呼ぶ（transform）。
 * その引数の値を順に受け取って数える
 */
function guardRawFactory(factory: Factory, name: string, max: number): Factory {
  type Node = { compile: () => { evaluate: (scope: unknown) => unknown } };
  const create = (scope: unknown) =>
    new Proxy(factory(scope), {
      apply(target, self, [nodes, ...rest]) {
        const values: unknown[] = [];
        const counted = (nodes as Node[]).map((node) => ({
          compile: () => {
            const code = node.compile();
            return {
              evaluate: (s: unknown) => {
                const value = code.evaluate(s);
                values.push(value);
                checkCombined(name, values, broadcastShape, max);
                return value;
              },
            };
          },
        }));
        return Reflect.apply(target, self, [counted, ...rest]);
      },
    });
  return Object.assign(create, factory) as Factory;
}

const ELEMENTWISE = [
  "add", "subtract", "dotMultiply", "dotDivide", "dotPow", "mod", "nthRoot", "atan2", "gcd", "lcm", "to",
  "equal", "unequal", "smaller", "smallerEq", "larger", "largerEq", "compareText", "equalText",
  "and", "or", "xor", "bitAnd", "bitOr", "bitXor", "leftShift", "rightArithShift", "rightLogShift",
];

type IndexLike = { isIndex?: unknown; size: () => number[]; max: () => unknown[] };
const isIndex = (v: unknown): v is IndexLike => !!v && typeof v === "object" && (v as IndexLike).isIndex === true;

/** 添字の選ぶ数（同じ位置をくり返すと、元より大きくなる） */
function checkSelection(index: unknown, max: number): void {
  if (isIndex(index) && peak(index.size()) > max) throw new CalcSizeError("subset", max);
}

/** いまの大きさ size を、位置 last（0 始まり）まで届くように広げた要素数が上限を超えるか */
function checkGrowth(fn: string, size: number[], last: unknown[], max: number): void {
  const rank = Math.max(size.length, last.length);
  const dims = Array.from({ length: rank }, (_, i) => {
    const at = num(last[i]);
    return Math.max(size[i] ?? 1, Number.isFinite(at) ? at + 1 : 0);
  });
  if (peak(dims) > max) throw new CalcSizeError(fn, max);
}

type Fn = (...args: unknown[]) => unknown;
type Factory = ((scope: unknown) => Fn) & { fn: string };

function guardFactory(factory: Factory, check: (args: unknown[]) => void): Factory {
  // Proxy で包むと、mathjs が型つき関数として見る持ち物がそのまま残る
  const create = (scope: unknown) =>
    new Proxy(factory(scope), {
      apply(target, self, args) {
        check(args);
        return Reflect.apply(target, self, args);
      },
    });
  return Object.assign(create, factory) as Factory;
}

/** mathjs の factory の一覧のうち、大きくなる演算だけを上限付きにしたもの（create に渡す） */
export function guardedFactories<T extends object>(all: T, max = MAX_CALC_ELEMENTS): T {
  const out = { ...all } as Record<string, unknown>;
  const guard = (name: string, check: (args: unknown[]) => void) => {
    const key = `create${name[0].toUpperCase()}${name.slice(1)}`;
    const factory = ownGet(out, key) as Factory | undefined;
    if (factory) ownSet(out, key, guardFactory(factory, check));
  };
  // 添字への代入は、この subset を直接呼ぶ。文字列は位置まで伸びる
  const checkSubset = ([object, index, replacement]: unknown[]) => {
    checkSelection(index, max);
    if (typeof object === "string" && replacement !== undefined && isIndex(index)) {
      checkGrowth("subset", [object.length], index.max(), max);
    }
  };
  guard("subset", checkSubset);
  // 式の中で呼ぶ subset は、別に持つ版
  const transform = ownGet(out, "createSubsetTransform") as Factory | undefined;
  if (transform) ownSet(out, "createSubsetTransform", guardFactory(transform, checkSubset));
  for (const name of ["and", "or", "bitAnd", "bitOr"]) {
    const key = `create${name[0].toUpperCase()}${name.slice(1)}Transform`;
    const raw = ownGet(out, key) as Factory | undefined;
    if (raw) ownSet(out, key, guardRawFactory(raw, name, max));
  }
  const map = ownGet(out, "createMapTransform") as Factory | undefined;
  if (map) ownSet(out, "createMapTransform", guardMapFactory(map, max));
  const slices = ownGet(out, "createMapSlicesTransform") as Factory | undefined;
  if (slices) ownSet(out, "createMapSlicesTransform", guardSlicesFactory(slices, max));
  return out as T;
}

type MatrixProto = Record<"subset" | "set" | "resize", Fn> & object;
type MatrixSelf = { size: () => number[] };

/** 行列が広がるメソッドを上限付きにする。クラスは mathjs のインスタンスごとなので、ほかへは響かない */
export function guardMatrixGrowth(math: object, max = MAX_CALC_ELEMENTS): void {
  for (const name of ["DenseMatrix", "SparseMatrix"]) {
    const proto = (ownGet(math as Record<string, unknown>, name) as { prototype: MatrixProto } | undefined)?.prototype;
    if (!proto) continue;
    const { subset, set, resize } = proto;
    proto.subset = function (this: MatrixSelf, ...args: unknown[]) {
      const index = args[0];
      checkSelection(index, max);
      if (args.length > 1 && isIndex(index)) checkGrowth("subset", this.size(), index.max(), max);
      return subset.apply(this, args);
    };
    proto.set = function (this: MatrixSelf, ...args: unknown[]) {
      if (Array.isArray(args[0])) checkGrowth("set", this.size(), args[0], max);
      return set.apply(this, args);
    };
    proto.resize = function (this: MatrixSelf, ...args: unknown[]) {
      if (productOf(args[0]) > max) throw new CalcSizeError("resize", max);
      return resize.apply(this, args);
    };
  }
}
