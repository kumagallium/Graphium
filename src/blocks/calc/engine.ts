// calc ブロックの評価エンジン
//
// Numi 風の「1 行 1 式」テキストを上から順に評価する。
// - 変数への代入（`target = 5 g`）は同じブロック内の後続行から参照できる
// - 変数スコープはブロック内で閉じる（ブロック間共有はしない。共有すると
//   ブロック順序への依存や SidePeek との整合が壊れやすくなるため）
// - 空行と `#` / `//` 始まりの行はコメントとして素通しする
// - エラーは行単位で表示し、他の行の評価は止めない
// - `*` `/` `^` は列（1 次元の配列）に対して行ごとの演算にする（行列演算にはしない）

import { loadMathJs } from "./mathjs-loader";
import { CJK_LETTER, hasPlusMinus, readFamiliar } from "./familiar";
import { CalcSizeError } from "./size-guard";
import { createFitFunctions, formatBound, formatFit, isPolyFit } from "./fit";
import type { UnitAdapter } from "./fit";
import type { MathNode } from "mathjs";
import { en } from "../../i18n/en";
import type {
  TableColumnData,
  TableColumnsIndex,
  TableRowNamesIndex,
} from "../../features/table-meta/types";

// ── 文言 ─────────────────────────────────────────────
// エンジンは i18n の本体（React・設定のモジュールにつながる）を読まない。Web Worker の中
// （チャットの計算の案の試し評価）でも動かすため。画面側は計算ブロックの view が
// setCalcTranslator で i18n の t を渡し、渡されるまで・Worker の中は英語の辞書で出す

type Translate = (key: string, params?: Record<string, string>) => string;

const englishTranslate: Translate = (key, params) => {
  const text = (en as Record<string, string>)[key] ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (m, name: string) => params[name] ?? m) : text;
};

let translate: Translate = englishTranslate;

/** 文言の引き方を差し替える（画面側の i18n の t を渡す） */
export function setCalcTranslator(fn: Translate): void {
  translate = fn;
}

const t: Translate = (key, params) => translate(key, params);

export type CalcLineResult = {
  /** 元の行テキスト（表示は view 側が持つのでここでは判定材料のみ） */
  kind: "empty" | "comment" | "value" | "error";
  /** kind === "value" のときの整形済み結果 */
  text?: string;
  /** 値は返せたが注意が要るとき（フィット範囲外の外挿など）の一言 */
  warn?: string;
  /** 式が途中で終わっている（打っている途中の行では、エラーを出さずに待つ） */
  incomplete?: true;
  /** 行に収まらない補足（フィットの適用範囲など）。hover で読ませる */
  detail?: string;
};

export function isCommentLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("#") || t.startsWith("//");
}

/**
 * props.results（評価スナップショットの JSON）を安全に読む。壊れていたら空扱い。
 * 表示（view）と Markdown 書き出し（to-markdown）の両方が使う。
 */
export function parseCalcResults(raw: string): CalcLineResult[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 結果の表示整形。有効数字を抑えて秤量値として読める形にする */
function formatValue(math: Awaited<ReturnType<typeof loadMathJs>>, value: unknown): string {
  // 関数定義（`f(x) = x^2`）などは値表示せずシグネチャだけ見せる
  if (typeof value === "function") return "ƒ";
  // フィットは係数の羅列より次数・当てはまり・適用範囲のほうが判断に効く
  if (isPolyFit(value)) return formatFit(value, t).text;
  if (value === undefined) return "";
  return math.format(value, { notation: "auto", precision: 8 });
}

/**
 * 1 列分を mathjs へ渡す値にする。単位が揃っていれば単位付き数量の配列に。
 * 読めないセル（null）は NaN にして行の位置を保つ。列どうしの計算ではその行だけ
 * NaN になり、集計（AGGREGATES）は NaN を飛ばす
 */
function toMathColumn(math: Awaited<ReturnType<typeof loadMathJs>>, data: TableColumnData): unknown {
  const values = data.values.map((v) => (v === null ? NaN : v));
  if (data.unit) {
    try {
      // mathjs が知らない単位表記（"個" など）は throw する。その列は素の数値で返す
      math.unit(1, data.unit);
      return values.map((v) => math.unit(v, data.unit!));
    } catch {
      /* 数値のまま */
    }
  }
  return values;
}

/**
 * 1 セルを mathjs へ渡す値にする。列の単位が揃っていればそれを、揃っていなければ
 * そのセル自身の単位を付ける（mathjs の知らない単位なら素の数値）
 */
function toMathCell(
  math: Awaited<ReturnType<typeof loadMathJs>>,
  data: TableColumnData,
  rowIndex: number,
): unknown {
  const value = data.values[rowIndex];
  if (value === null || value === undefined) return NaN;
  const unit = data.unit ?? data.cellUnits?.[rowIndex];
  if (unit) {
    try {
      return math.unit(value, unit);
    } catch {
      /* 数値のまま */
    }
  }
  return value;
}

/** 空欄の行（NaN、または値が NaN の単位付き数量）か */
export function isBlankValue(v: unknown): boolean {
  if (typeof v === "number") return Number.isNaN(v);
  if (v && typeof v === "object" && "value" in v) {
    const value = (v as { value: unknown }).value;
    return typeof value === "number" && Number.isNaN(value);
  }
  return false;
}

/**
 * 行ごとに、いくつかの列（またはスカラー）をまとめる関数。`rowmean(col(…,"1回目"), col(…,"2回目"), …)`。
 * 測定を数回くり返して横に並べた表（Excel なら =AVERAGE(C3:G3) を下へコピーする形）のため。
 * 空欄（NaN）は飛ばす。Excel の AVERAGE と同じく、5 回中 2 回しか測っていない行は 2 回の平均になる。
 * 全部が空欄の行は NaN（空欄）のまま。長さの違う列は、短い列の足りない行を空欄として扱う
 */
function rowwiseOf(math: Awaited<ReturnType<typeof loadMathJs>>, kind: "mean" | "sum") {
  return (...cols: unknown[]): unknown[] => {
    if (cols.length === 0) throw new Error(`row${kind}: give one or more columns`);
    const arrays = cols.map((c) => {
      const plain = math.isMatrix(c) ? (c as { toArray: () => unknown[] }).toArray() : c;
      if (Array.isArray(plain) && plain.some(Array.isArray)) throw new Error(`row${kind}: columns must be one-dimensional`);
      return Array.isArray(plain) ? plain : null;
    });
    const length = Math.max(0, ...arrays.map((a) => a?.length ?? 0));
    const out: unknown[] = [];
    for (let i = 0; i < length; i++) {
      const values = cols
        .map((c, k) => (arrays[k] ? arrays[k]![i] : c))
        .filter((v) => v !== undefined && !isBlankValue(v));
      if (values.length === 0) {
        out.push(NaN);
        continue;
      }
      // 先頭の値から足し始める（0 から始めると、単位付きの値に素の 0 を足せない）
      const sum = values.slice(1).reduce((acc: unknown, v) => math.add(acc as never, v as never), values[0] as unknown);
      out.push(kind === "sum" ? sum : math.divide(sum as never, values.length));
    }
    return out;
  };
}

/**
 * 空欄を飛ばして集計する関数。列の空欄は NaN で行の位置を保っているので、
 * そのままでは `sum` が NaN になる。表計算ソフトの SUM と同じく空欄は無いものとして扱う。
 * 一覧に無い関数（cumsum など）は NaN がそのまま伝わる — 黙って詰めると行がずれるので、
 * 見える NaN の方がよい
 */
export const AGGREGATES = [
  "sum", "prod", "mean", "median", "mode", "min", "max",
  "std", "variance", "mad", "quantileSeq", "count",
] as const;

function skipBlanksIn(math: Awaited<ReturnType<typeof loadMathJs>>, name: (typeof AGGREGATES)[number]) {
  const fn = math[name] as (...args: unknown[]) => unknown;
  return (...args: unknown[]): unknown =>
    fn(
      ...args.map((arg) => {
        // 1 次元の配列（列）だけ空欄を除く。スカラーや dim などの引数はそのまま
        const plain = math.isMatrix(arg) ? arg.toArray() : arg;
        if (!Array.isArray(plain) || plain.some(Array.isArray)) return arg;
        return plain.filter((v) => !isBlankValue(v));
      }),
    );
}

/**
 * `*` `/` `^` を行ごとの演算（dotMultiply / dotDivide / dotPow）に差し替える。
 * mathjs では `*` が行列積、`/` が逆行列を使う割り算、`^` が行列冪なので、列どうしに
 * 使うと "Matrix must be square" で落ちるか、内積のスカラーが黙って返る。計算ブロックの
 * 表は 1 次元の列しか作らないので行列演算の出番は無く、書いた人は「同じ行の値どうしの
 * 計算」を期待する（実際に col("表","投入量")/col("表","MW") と書いて ? になった）。
 * スカラーと単位付き数量では結果は変わらない（実測）。`.*` `./` `.^` と明示した式も
 * そのまま通る
 *
 * mathjs の transform は、置き換えたノードの中へは降りない。置き換えるときは引数も
 * 自分で差し替える（`S * S * T` の内側の `S * S` が行列積＝内積のまま残り、
 * 黙って違う値になっていた）
 */
function toElementwise(math: Awaited<ReturnType<typeof loadMathJs>>, node: MathNode): MathNode {
  return node.transform((n) => {
    if (!math.isOperatorNode(n)) return n;
    const op = n.fn === "multiply" ? [".*", "dotMultiply"] : n.fn === "divide" ? ["./", "dotDivide"] : n.fn === "pow" ? [".^", "dotPow"] : null;
    if (!op) return n;
    const args = n.args.map((a) => toElementwise(math, a));
    return new math.OperatorNode(op[0] as any, op[1] as any, args, n.implicit);
  });
}

/**
 * 近似を関数の形で呼ぶ `fit(T)` を、`polyval(fit, T)` に読み替える。
 *
 * 数式では近似した関数に値を入れる形（κ(T)）で書くのが普通なので、その書き方も通す。
 * 値そのものを呼べる関数にせず式の木を読み替えるのは、近似をオブジェクトのまま保つため
 * （保存・表示・範囲外の警告・表の見せ方は polyval の呼び出しを見ている）。
 * 関数の定義の引数と同じ名前は、引数のほうを指すので読み替えない
 */
function toFitCalls(math: Awaited<ReturnType<typeof loadMathJs>>, node: MathNode, scope: Map<string, unknown>): MathNode {
  const params = new Set<string>();
  node.traverse((n) => {
    if (math.isFunctionAssignmentNode(n)) for (const p of n.params) params.add(p);
  });
  const rewrite = (root: MathNode): MathNode =>
    root.transform((n) => {
      if (!math.isFunctionNode(n) || !math.isSymbolNode(n.fn) || n.args.length !== 1) return n;
      const name = n.fn.name;
      if (params.has(name) || !isPolyFit(scope.get(name))) return n;
      return new math.FunctionNode(new math.SymbolNode("polyval"), [new math.SymbolNode(name), rewrite(n.args[0])]);
    });
  return rewrite(node);
}

/**
 * 式から使わせない mathjs の関数。mathjs のインスタンスはアプリで 1 つを共有するので、
 * 単位の定義（createUnit）や設定（config）を書き換えると、ほかの計算ブロックの値が
 * 黙って変わる。文字列を式として評価する関数（evaluate / parse …）は、ほかの守りを
 * くぐる入口になる。ノートは共有・取り込みされ、AI も式を書くので、式の側では塞ぐ
 * （エンジン自身は JavaScript から math.parse を呼ぶので、インスタンスからは消さない）
 */
const DENIED_FUNCTIONS = new Set([
  "import", "createUnit", "config", "evaluate", "parse", "compile", "parser", "chain", "typed",
  "simplify", "simplifyConstant", "simplifyCore", "derivative", "rationalize", "resolve",
  "leafCount", "symbolicEqual", "help", "reviver", "replacer",
]);

/** 式の中の使わせない名前（上の関数と、Unit・Parser などのクラス）。無ければ null */
function deniedSymbolIn(math: Awaited<ReturnType<typeof loadMathJs>>, node: MathNode): string | null {
  let found: string | null = null;
  node.traverse((n) => {
    if (found || !math.isSymbolNode(n)) return;
    const name = n.name;
    const isClass =
      /^[A-Z]/.test(name) &&
      Object.prototype.hasOwnProperty.call(math, name) &&
      typeof (math as unknown as Record<string, unknown>)[name] === "function";
    if (DENIED_FUNCTIONS.has(name) || isClass) found = name;
  });
  return found;
}

/**
 * `col("表","列") = 式` / `table["表"]["列"] = 式` の行。書いた人は表の列へ書き戻したいが、
 * 前者は mathjs が左辺を拒み、後者は添字代入として**通ってしまう**（評価ごとの一時
 * オブジェクトを書き換えるだけで、表には何も書かれない）。どちらも評価せず、
 * 入口（変数に入れて、結果の隣の ⇥ で表と列を選ぶ）を、その行の表・列・右辺を使った
 * 具体例つきで案内する。「名前 = 式」とだけ言っても何のことか伝わらなかった
 */
const COLUMN_ASSIGNMENT =
  /^\s*(?:col(?:umn)?\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)|table\[\s*"([^"]+)"\s*\]\s*\[\s*"([^"]+)"\s*\])\s*=(?!=)\s*(.*)$/;

/** 案内に載せる右辺の長さ。長い式はツールチップに収まらないので切る */
const EXAMPLE_RHS_MAX = 40;

function explainColumnAssignment(line: string): string | null {
  const m = line.match(COLUMN_ASSIGNMENT);
  if (!m) return null;
  const table = m[1] ?? m[3];
  const column = m[2] ?? m[4];
  const rhsRaw = m[5].trim();
  const rhs =
    rhsRaw === "" ? "…" : rhsRaw.length > EXAMPLE_RHS_MAX ? rhsRaw.slice(0, EXAMPLE_RHS_MAX - 1) + "…" : rhsRaw;
  return t("calc.errorAssignToColumn", { table, column, rhs });
}

/**
 * mathjs の素のエラーのうち、計算ブロックの使い方に直結するものだけ言い換える。
 * `3 = x` のような左辺は "Invalid left hand side of assignment" で落ちる。
 * 左辺に書けるのが変数名だけだと言えないと自力で抜けられない
 */
function explainError(e: unknown, math?: Awaited<ReturnType<typeof loadMathJs>>): string {
  if (e instanceof CalcSizeError) return t("calc.tooManyValues", { name: e.fn, max: e.max.toLocaleString("en-US") });
  const message = e instanceof Error ? e.message : String(e);
  if (/Invalid left hand side of assignment/.test(message)) return t("calc.errorAssignLeftSide");
  // 知らない名前が、大文字・小文字だけ違う単位（Ohm → ohm）や記号（Ω）なら、その単位を案内する。
  // 書いた人も AI も「Undefined symbol Ohm」だけでは直し方が分からない
  const undefinedName = message.match(/^Undefined symbol (\S+)$/)?.[1];
  const unit = undefinedName && math ? unitNameFor(math, undefinedName) : null;
  if (unit) return t("calc.errorUnitName", { name: undefinedName!, unit });
  if (undefinedName) return t("calc.errorUndefinedName", { name: undefinedName });
  const undefinedFunction = message.match(/^Undefined function (\S+)$/)?.[1];
  if (undefinedFunction) return t("calc.errorUndefinedFunction", { name: undefinedFunction });
  if (/^Units do not match/.test(message)) return t("calc.errorUnitsMismatch");
  return message;
}

/** 構文のエラーが起きた位置（0 始まり）。構文のエラーでなければ null */
function syntaxErrorAt(e: unknown): number | null {
  const at = e instanceof Error ? (e as Error & { char?: unknown }).char : undefined;
  return typeof at === "number" ? at - 1 : null;
}

/** エラーに載せる、読めなかった場所の文字数 */
const NEAR_MAX = 12;

/**
 * 単位の記号を mathjs の単位名に置き換える（Ω → ohm、℃・°C → degC、µs・μs → us）。
 * 文字列（"…"・'…'。表名・列名）の中は変えない
 */
export function normalizeUnitSymbols(line: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += line[++i] ?? "";
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "Ω") out += "ohm";
    else if (ch === "℃") out += "degC";
    else if (ch === "°" && line[i + 1] === "C") {
      out += "degC";
      i++;
    } else if ((ch === "µ" || ch === "μ") && /[A-Za-z]/.test(line[i + 1] ?? "")) out += "u";
    else out += ch;
  }
  return out;
}

/** 単位の書き間違いらしい名前から、mathjs の単位名を探す（見つからなければ null） */
const UNIT_ALIASES: Record<string, string> = { "Ω": "ohm", omega: "ohm", ohms: "ohm", "℃": "degC", celsius: "degC", siemens: "S" };
function unitNameFor(math: Awaited<ReturnType<typeof loadMathJs>>, name: string): string | null {
  const alias = UNIT_ALIASES[name] ?? UNIT_ALIASES[name.toLowerCase()];
  if (alias) return alias;
  const units = (math as unknown as { Unit?: { UNITS?: Record<string, unknown> } }).Unit?.UNITS ?? {};
  const lower = name.toLowerCase();
  const hits = Object.keys(units).filter((u) => u.toLowerCase() === lower && u !== name);
  return hits.length === 1 ? hits[0] : null;
}

/**
 * フィット関数に渡す単位の窓口。mathjs の Unit をここだけで扱い、fit.ts は
 * mathjs に依存しないでおく（テストが軽くなり、単位の扱いも 1 か所に閉じる）。
 */
function unitAdapterFor(math: Awaited<ReturnType<typeof loadMathJs>>): UnitAdapter {
  const asUnit = (v: unknown): { toNumber: (u: string) => number; formatUnits: () => string } | null => {
    if (!v || typeof v !== "object") return null;
    const u = v as { toNumber?: unknown; formatUnits?: unknown };
    return typeof u.toNumber === "function" && typeof u.formatUnits === "function"
      ? (v as { toNumber: (u: string) => number; formatUnits: () => string })
      : null;
  };
  return {
    unitOf: (v) => {
      const u = asUnit(v);
      if (!u) return null;
      try {
        return u.formatUnits() || null;
      } catch {
        return null;
      }
    },
    toNumberIn: (v, unit) => {
      const u = asUnit(v);
      if (!u) return typeof v === "number" ? v : NaN;
      // 換算できない単位同士（K と g など）はここで throw し、行のエラーになる
      return u.toNumber(unit);
    },
    make: (value, unit) => math.unit(value, unit),
  };
}

/** 評価の途中で見える、1 行分の式と値。文字にする前の値が要る見せ方のため */
export type CalcObservation = {
  /** source の行番号（0 始まり） */
  lineIndex: number;
  node: MathNode;
  value: unknown;
  result: CalcLineResult;
  math: Awaited<ReturnType<typeof loadMathJs>>;
  /** この行を評価した時点の変数で、式の一部を評価する（近似の元の点を取り出すのに使う） */
  evaluate: (node: MathNode) => unknown;
};

/** protectUnits が、単位として読ませる名前に付ける印 */
export const UNIT_PREFIX = "unit__";

/**
 * 数のすぐ後ろに書いた単位を、同じ名前の変数に隠されないようにする（`812 S/cm` の S を、
 * 変数 S = ゼーベック係数 ではなくジーメンスとして読む）。隠されている名前だけを印付きの
 * 名前に替え、その名前に単位を割り当てる。`/` の後ろは、空白なしで続くところまでを単位と
 * みなす（`5 g / m` の m は変数のまま）。`to` の後ろはすべて単位
 */
export function protectUnits(math: Awaited<ReturnType<typeof loadMathJs>>, line: string, scope: Map<string, unknown>): string {
  const swap = (text: string) =>
    text.replace(/[A-Za-z_]\w*/g, (name) => {
      if (!scope.has(name)) return name;
      try {
        scope.set(UNIT_PREFIX + name, math.unit(name));
        return UNIT_PREFIX + name;
      } catch {
        return name; // 単位に無い名前（2 x など）は変数のまま
      }
    });
  const name = String.raw`[A-Za-z]\w*(?:\^-?\d+)?`;
  const run = new RegExp(String.raw`(?<![\w.${CJK_LETTER}])(\d+\.?\d*(?:[eE][-+]?\d+)?\s*)(${name}(?![\w(])(?:[*/](?:${name}(?![\w(])|\([^()"]*\)))*)`, "gu");
  // 文字列（表名・列名）と注釈の中は変えない
  return line
    .split(/("(?:[^"\\]|\\.)*"|#.*$)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(run, (_, n: string, unit: string) => n + swap(unit))
            .replace(/\bto\s+(.+)$/, (m) => m.slice(0, 2) + swap(m.slice(2))),
    )
    .join("");
}

export type EvaluateOutcome = {
  /** 行ごとの評価結果（表示用） */
  lines: CalcLineResult[];
  /**
   * exportNames で指定した変数の、表のセルに書ける文字列表現。
   * スカラーは長さ 1、配列は要素ごと。セルに書けない値（関数など）の変数は含まれない
   */
  exports: Record<string, string[]>;
  /**
   * 書き戻しで飛ばす基準行（references）のうち、計算値が表の値と違うもの。
   * 基準行は書かないので、ずれは表に出ない — 式が基準を再現できていない兆しとして返す
   */
  referenceMismatches: CalcReferenceMismatch[];
};

/** 書き戻しで飛ばす基準行 1 つ。変数 name の、その行にあたる計算値を表のセルと比べる */
export type CalcReferenceCheck = { name: string; table: string; column: string; row: string };

export type CalcReferenceMismatch = {
  name: string;
  row: string;
  /** 計算値（セルに書くときと同じ表現） */
  computed: string;
  /** 表のセルの値 */
  cell: string;
};

/**
 * 2 つの値が同じ量か。単位が両方にあれば相手の単位へ換算して比べ、片方にしか無ければ
 * それぞれの表示単位の数値で比べる（表の列に単位を書かない使い方を誤検知しない）。
 * 浮動小数の誤差は相対 1e-9 まで同じとみなす
 */
function sameQuantity(math: Awaited<ReturnType<typeof loadMathJs>>, a: unknown, b: unknown): boolean {
  const isUnit = (v: unknown) => !!v && typeof v === "object" && typeof (v as any).toNumber === "function" && typeof (v as any).formatUnits === "function";
  const plain = (v: unknown): number => (isUnit(v) ? (v as any).toNumber((v as any).formatUnits()) : Number(v));
  let x: number;
  let y: number;
  try {
    if (isUnit(a) && isUnit(b)) {
      const unit = (b as any).formatUnits();
      x = (a as any).toNumber(unit);
      y = (b as any).toNumber(unit);
    } else {
      x = plain(a);
      y = plain(b);
    }
  } catch {
    return false; // 次元の違う単位（g と mol）は換算できない = 違う量
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return true; // 比べられないものは注意しない
  if (x === y) return true;
  return Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
}

/** 変数の評価値を表のセルに書ける文字列の並びにする。書けない値は null */
function toCellTexts(
  math: Awaited<ReturnType<typeof loadMathJs>>,
  value: unknown,
): string[] | null {
  const one = (v: unknown): string | null => {
    // 空欄の行から出た値は空のセルにする（"NaN" と書き込まない）
    if (isBlankValue(v)) return "";
    if (typeof v === "number" || typeof v === "bigint") return math.format(v, { notation: "auto", precision: 8 });
    // mathjs の Unit / Fraction / BigNumber は formatter に任せる
    if (v && typeof v === "object" && typeof (v as { toString?: unknown }).toString === "function") {
      try {
        return math.format(v, { notation: "auto", precision: 8 });
      } catch {
        return null;
      }
    }
    return null;
  };
  // Matrix は素の配列に開く
  const plain =
    value && typeof (value as { toArray?: () => unknown[] }).toArray === "function"
      ? (value as { toArray: () => unknown[] }).toArray()
      : value;
  if (Array.isArray(plain)) {
    const texts: string[] = [];
    for (const v of plain) {
      const text = one(v);
      if (text === null) return null; // 入れ子配列などはセルに書けない
      texts.push(text);
    }
    return texts;
  }
  const text = one(plain);
  return text === null ? null : [text];
}

/**
 * ソース全体を評価して行ごとの結果を返す。
 * 評価は毎回まっさらなスコープで行う（前回評価の残留変数を持ち越さない）。
 *
 * tables には表の列データが入り、`table["秤量表"]["質量"]` /
 * `col("秤量表", "質量")` として参照できる。列内で単位表記が揃っていれば
 * 単位付き数量になる（`sum` が `3 g` を返す）。
 * 読み取りは片方向で、表へ書くのは書き戻し（writeback）だけ — それも
 * ここでは値を文字列にして返すのみで、実際の書き込みはホストが行う。
 */
export async function evaluateSource(
  source: string,
  tables?: TableColumnsIndex,
  exportNames?: string[],
  /** 表の行の名前。`cell("表", "行", "列")` が行を引くのに使う */
  rowNames?: TableRowNamesIndex,
  /** 書き戻しで飛ばす基準行。計算値が表の値と合っているかを確かめる */
  references?: CalcReferenceCheck[],
  /** 値の出た行ごとに、構文木と値そのものを受け取る（表の見せ方を組む table-view.ts が使う） */
  observe?: (observation: CalcObservation) => void,
  /** 数の後ろの名前は、同じ名前の変数があっても単位として読む（protectUnits）。既存のブロックの値を変えないよう既定は false */
  unitsFirst = false,
): Promise<EvaluateOutcome> {
  const math = await loadMathJs();
  const scope = new Map<string, unknown>();
  if (tables) {
    // 表由来の変数を先に置く。以降の行で同じ名前に代入されたら、そちらが勝つ
    const index: Record<string, Record<string, unknown>> = {};
    for (const [tableName, columns] of Object.entries(tables)) {
      const cols: Record<string, unknown> = {};
      for (const [columnName, data] of Object.entries(columns)) {
        cols[columnName] = toMathColumn(math, data);
      }
      index[tableName] = cols;
    }
    // col("表", "列"): 無い表・無い列は理由の分かるエラーにする
    const lookup = (tableName: unknown, columnName: unknown): unknown => {
      const cols = index[String(tableName)];
      if (!cols) throw new Error(t("calc.errorTableNotFound", { name: String(tableName) }));
      const values = cols[String(columnName)];
      if (values === undefined) throw new Error(t("calc.errorColumnNotFound", { name: String(columnName) }));
      return values;
    };
    scope.set("table", index);
    scope.set("col", lookup);
    scope.set("column", lookup);
    // cell("表", "行", "列"): 1 列目のテキストで行を引き、その行の 1 セルを返す。
    // 行の番号（col(...)[2]）と違って、行を足したり並べ替えたりしても同じセルを指す
    scope.set("cell", (tableName: unknown, rowName: unknown, columnName: unknown): unknown => {
      const table = String(tableName);
      const columns = tables[table];
      if (!columns) throw new Error(t("calc.errorTableNotFound", { name: table }));
      const data = columns[String(columnName)];
      if (data === undefined) throw new Error(t("calc.errorColumnNotFound", { name: String(columnName) }));
      // 同じ名前の行は先にある方を採る（表・列の同名と同じ規則）
      const rowIndex = (rowNames?.[table] ?? []).indexOf(String(rowName).trim());
      if (rowIndex < 0) throw new Error(t("calc.errorRowNotFound", { name: String(rowName) }));
      const value = toMathCell(math, data, rowIndex);
      // 空欄は NaN で黙って先へ流さず、どのセルかを言う（1 セルを名指しした以上、ほぼ記入漏れ）
      if (isBlankValue(value)) {
        throw new Error(t("calc.errorCellEmpty", { name: `${table} / ${String(rowName)} / ${String(columnName)}` }));
      }
      return value;
    });
  }
  // スコープに置いた名前は mathjs の同名関数より先に引かれる
  for (const name of AGGREGATES) scope.set(name, skipBlanksIn(math, name));
  // 行ごとの平均・合計（Excel の AVERAGE(C3:G3) / SUM(C3:G3) にあたる）。空欄は飛ばす
  scope.set("rowmean", rowwiseOf(math, "mean"));
  scope.set("rowsum", rowwiseOf(math, "sum"));
  // 測定点の違う物性値を揃えるための多項式フィット。mathjs には無いので自前で足す
  // （詳細と設計の決め事は fit.ts）。表があってもなくても使えるようスコープ外に置く
  const fit = createFitFunctions(unitAdapterFor(math));
  scope.set("polyfit", fit.polyfit);
  scope.set("polyval", fit.polyval);
  scope.set("coeffs", fit.coeffs);
  scope.set("r2", fit.r2);
  scope.set("linspace", fit.linspace);

  const lines = source.split("\n").map((line, lineIndex): CalcLineResult => {
    const trimmed = line.trim();
    if (trimmed === "") return { kind: "empty" };
    if (isCommentLine(line)) return { kind: "comment" };
    const columnAssignment = explainColumnAssignment(trimmed);
    if (columnAssignment) return { kind: "error", text: columnAssignment };
    if (hasPlusMinus(trimmed)) return { kind: "error", text: t("calc.errorPlusMinus") };
    fit.resetExtrapolation();
    try {
      const familiar = readFamiliar(trimmed, (name) => scope.has(name));
      if (familiar.ambiguousComma) return { kind: "error", text: t("calc.errorThousands") };
      const normalized = normalizeUnitSymbols(familiar.text);
      const text = unitsFirst ? protectUnits(math, normalized, scope) : normalized;
      let written: MathNode;
      try {
        written = math.parse(text);
      } catch (e) {
        const at = syntaxErrorAt(e);
        // 左辺の書き間違いは、位置より直し方を言う（explainError）
        if (at === null || /left hand side/.test((e as Error).message)) throw e;
        const near = text.slice(at).split(UNIT_PREFIX).join("").trim();
        return near === "" || near.startsWith("#")
          ? { kind: "error", text: t("calc.errorIncomplete"), incomplete: true }
          : { kind: "error", text: t("calc.errorSyntax", { near: near.length > NEAR_MAX ? `${near.slice(0, NEAR_MAX)}…` : near }) };
      }
      const denied = deniedSymbolIn(math, written);
      if (denied) return { kind: "error", text: t("calc.deniedFunction", { name: denied }) };
      // これより後（評価・表の見せ方・来歴）は、polyval の形だけを見ればよい
      const parsed = toFitCalls(math, written, scope);
      const value = toElementwise(math, parsed).compile().evaluate(scope);
      const result: CalcLineResult = { kind: "value", text: formatValue(math, value) };
      // 行に収まらない適用範囲は hover に逃がす（結果カラムは左が切れるため）
      if (isPolyFit(value)) result.detail = formatFit(value, t).detail;
      // 外挿は値を返した上で警告する。throw にすると後続の ZT 計算ごと落ちる
      const extrapolated = fit.takeExtrapolation();
      if (extrapolated) {
        result.warn =
          extrapolated.lo === extrapolated.hi
            ? t("calc.fitExtrapolatedAt", { at: formatBound(extrapolated.lo) })
            : t("calc.fitExtrapolated", {
                lo: formatBound(extrapolated.lo),
                hi: formatBound(extrapolated.hi),
              });
      }
      observe?.({
        lineIndex,
        node: parsed,
        value,
        result,
        math,
        evaluate: (n) => toElementwise(math, n).compile().evaluate(scope),
      });
      return result;
    } catch (e) {
      return { kind: "error", text: explainError(e, math) };
    }
  });

  const exports: Record<string, string[]> = {};
  for (const name of exportNames ?? []) {
    if (!scope.has(name)) continue;
    const texts = toCellTexts(math, scope.get(name));
    if (texts) exports[name] = texts;
  }

  const referenceMismatches: CalcReferenceMismatch[] = [];
  for (const ref of references ?? []) {
    if (!scope.has(ref.name) || !exports[ref.name]) continue;
    const data = tables?.[ref.table]?.[ref.column];
    const rowIndex = (rowNames?.[ref.table] ?? []).indexOf(ref.row);
    if (!data || rowIndex < 0) continue;
    const expected = toMathCell(math, data, rowIndex);
    if (isBlankValue(expected)) continue;
    const value = scope.get(ref.name);
    const plain =
      value && typeof (value as { toArray?: () => unknown[] }).toArray === "function"
        ? (value as { toArray: () => unknown[] }).toArray()
        : value;
    // スカラーは 1 行目にだけ書かれる（toCellTexts）ので、基準が 1 行目のときだけ比べる
    const computed = Array.isArray(plain) ? plain[rowIndex] : rowIndex === 0 ? plain : undefined;
    if (computed === undefined || isBlankValue(computed)) continue;
    if (sameQuantity(math, computed, expected)) continue;
    referenceMismatches.push({
      name: ref.name,
      row: ref.row,
      computed: exports[ref.name][rowIndex] ?? formatValue(math, computed),
      cell: formatValue(math, expected),
    });
  }
  return { lines, exports, referenceMismatches };
}
