// 計算ブロックの式を、数式の見た目（TeX）にする（純ロジック。描画はしない）
//
// 式の文字（`ZT = Sb^2 * sigma * T / kappa`）はプログラムの書き方で、Word の数式に慣れた人には
// 読みにくい。保存する文字は変えずに、読むときだけ分数・上付き・ギリシャ文字の形にする。
//
// 設計の決め事:
// - **式の意味は変えない**。構文木（mathjs）から組み立て、読めない行は null を返して
//   呼び出し側が元の文字のまま見せる（見た目のために行が消えることはない）
// - **変数と単位を書き分ける**。数のすぐ後ろの名前は、同じ名前の変数が無ければ単位として
//   立体にする（`5 g`）。変数は斜体。エンジンの読み方（変数が先）に合わせる
// - 表の列（`col("表","列")`）は、関数の呼び出しでなく「表.列」と読める形にする
// - 名前の `_` の後ろは下付きにする（`S_mean` → S の下に mean）

import type { MathNode } from "mathjs";
import { isCjkNameChar, readFamiliar } from "./familiar";
import { definedBy, trailingComment } from "./chain";
import { isCommentLine, normalizeUnitSymbols, protectUnits, UNIT_PREFIX } from "./engine";

/** mathjs のうち、ここで使う分だけ */
export type FormulaMath = {
  parse: (expr: string) => MathNode;
  format: (value: unknown, options?: unknown) => string;
  Unit: { isValuelessUnit: (name: string) => boolean };
  unit: (name: string) => unknown;
};

export type FormulaOptions = {
  /** `kappa`・`rho` のような名前をギリシャ文字にする */
  greek?: boolean;
  /** 上のブロックから渡ってくる変数の名前（単位と見分けるのに使う） */
  defined?: Iterable<string>;
  /**
   * 数の後ろの名前は、同じ名前の変数があっても単位として読む（エンジンの unitsFirst と同じ読み方。
   * 変数を受け渡すブロックで使う）
   */
  unitsFirst?: boolean;
  /** 読む表が 1 つだけのとき、式に表の名前を出さない（名前は tablesRead で取り、別に見せる） */
  hideSingleTable?: boolean;
};

export type FormulaLine =
  | { kind: "blank" }
  /** 注釈だけの行（`# 材料の情報`） */
  | { kind: "note"; text: string }
  | {
      kind: "formula";
      /** 注釈を除いた元の式 */
      raw: string;
      /** 数式の見た目。読めない式は null（raw をそのまま見せる） */
      tex: string | null;
      /** 行の右の注釈（`# 密度`） */
      label?: string;
      /** 右辺が数（と単位）だけ。答えを並べると同じ値が 2 つになる */
      literal: boolean;
      /** 関数の定義（`f(x) = …`）。答えを持たない */
      isFunction: boolean;
    };

/** 式に直接書いた列を、これより多いときは途中を省いて見せる */
const ARRAY_SHOWN_MAX = 6;

/**
 * 表の名前を外して列の名前だけで見せてよいか。数や式に見える名前（`1000`・`2 + 3`）は、
 * 名前だけにすると本物の数や式と見分けられないので、表の名前を付けたまま見せる
 */
function readsAsName(column: string): boolean {
  return /\p{L}/u.test(column) && !/^[\d+\-.(]/.test(column.trim()) && !/[=+*^]/.test(column);
}

/** mathjs が専用の形（根号・絶対値・指数など）で書く関数。こちらでは組み立てない */
const OWN_TEX = new Set(["sqrt", "cbrt", "nthRoot", "abs", "exp", "pow", "log", "log10", "log2", "factorial", "norm", "floor", "ceil", "conj", "transpose", "inv", "det"]);

/** 数式に出てよい TeX の命令（こちらで組み立てるものと、mathjs の既定の書き方が使うもの） */
const KNOWN_COMMANDS = new Set([
  "displaystyle", "mathit", "mathrm", "mathbf", "mathtt", "text", "textbackslash", "textasciicircum", "textasciitilde", "operatorname",
  "frac", "cdot", "times", "to", "rightarrow", "left", "right", "sqrt", "circ", "Omega", "mu", "infty", "pi", "tau", "phi", "varphi",
  "leq", "geq", "neq", "wedge", "vee", "veebar", "neg", "mod", "exp", "log", "ln", "lfloor", "rfloor", "lceil", "rceil",
  "begin", "end", "bmatrix", "cases", "top", "underline", "quad", "qquad", "ldots", "dots",
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa", "lambda", "nu", "xi",
  "rho", "varrho", "sigma", "varsigma", "upsilon", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi",
]);

const GREEK = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi",
  "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
  "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega",
]);

/** \text{…} の中に置く文字を守る */
export function escapeText(text: string): string {
  return text.replace(/[\\{}$&#^_%~]/g, (c) => (c === "\\" ? "\\textbackslash{}" : c === "^" ? "\\textasciicircum{}" : c === "~" ? "\\textasciitilde{}" : `\\${c}`));
}

/** 変数・関数の名前。1 文字はそのまま、長い名前は 1 語の斜体、`_` の後ろは下付き */
export function nameTex(name: string, greek = true): string {
  const at = name.indexOf("_");
  const base = at > 0 ? name.slice(0, at) : name;
  const sub = at > 0 ? name.slice(at + 1) : "";
  // 日本語の名前は、数式の斜体に字形が無いので本文の書体で書く
  const cjk = (text: string) => [...text].some(isCjkNameChar);
  const head = cjk(base) ? `\\text{${escapeText(base)}}` : greek && GREEK.has(base) ? `\\${base}` : base.length === 1 ? ` ${base}` : `\\mathit{${escapeText(base)}}`;
  return sub ? `${head}_{\\${cjk(sub) ? "text" : "mathrm"}{${escapeText(sub)}}}` : head;
}

/** 単位の名前を、論文の書き方に寄せる（degC → °C、ohm → Ω、uV → µV） */
function unitNameTex(name: string): string {
  if (name === "degC") return "{}^{\\circ}C";
  if (name === "ohm") return "\\Omega";
  if (/^u[A-Za-z]/.test(name)) return `\\mu ${escapeText(name.slice(1))}`;
  return escapeText(name);
}

/** 注釈を除いた式 */
function withoutComment(line: string): string {
  const comment = trailingComment(line);
  if (comment === undefined) return line.replace(/#\s*$/, "").trim();
  return line.slice(0, line.lastIndexOf(comment)).replace(/#\s*$/, "").trim();
}

const unwrap = (node: any): any => (node?.isParenthesisNode ? unwrap(node.content) : node);

/** 数を数式の書き方にする（1.2e-4 → 1.2×10⁻⁴） */
function numberTex(math: FormulaMath, value: unknown): string {
  const text = typeof value === "number" ? math.format(value, { notation: "auto", precision: 12 }) : String(value);
  const m = /^(-?[\d.]+)e([-+]?\d+)$/.exec(text);
  if (!m) return text;
  return m[1] === "1" ? `10^{${Number(m[2])}}` : `${m[1]}\\times10^{${Number(m[2])}}`;
}

/** 表の列・セルを読む式なら、その表の名前 */
function tableReadBy(node: any): string | null {
  const text = (n: any): string | null => (n?.isConstantNode && typeof n.value === "string" ? n.value : null);
  if (node?.isFunctionNode) {
    const fn = node.fn?.name;
    if ((fn === "col" || fn === "column") && node.args.length === 2) return text(node.args[0]);
    if (fn === "cell" && node.args.length === 3) return text(node.args[0]);
  }
  if (node?.isAccessorNode && node.object?.isAccessorNode && node.object.object?.name === "table") {
    return text(node.object.index?.dimensions?.[0]);
  }
  return null;
}

/** 節ごとの結果を覚える（同じ式の中で、同じ節には同じ答えを返す関数だけに使う） */
function remember<K, V>(read: (key: K) => V): (key: K) => V {
  const seen = new Map<K, V>();
  return (key) => {
    if (seen.has(key)) return seen.get(key) as V;
    const value = read(key);
    seen.set(key, value);
    return value;
  };
}

function buildTex(
  math: FormulaMath,
  root: MathNode,
  defined: Set<string>,
  greek: boolean,
  /** 表の名前を式に出さない（この計算が読む表は 1 つだけで、名前は見出しに 1 回出す） */
  hideTable = false,
): { tex: string; literal: boolean } {
  // 量と単位を読む 4 つは、どの節からも左の端まで読みに行く。覚えないと、長い掛け算で式の長さの 3 乗に近く遅くなる
  const isUnitName = remember((name: string) => {
    // エンジンと同じ規則（protectUnits）で単位と決まった名前
    if (name.startsWith(UNIT_PREFIX)) return true;
    if (defined.has(name)) return false;
    try {
      return math.Unit.isValuelessUnit(name);
    } catch {
      return false;
    }
  });
  /** 単位だけでできた式（`g/cm^3`・`J/(mol K)`）なら、立体で 1 行に書いた形。そうでなければ null */
  const unitTex = remember((raw: any): string | null => {
    const node = unwrap(raw);
    if (node?.isSymbolNode) return isUnitName(node.name) ? unitNameTex(node.name.replace(UNIT_PREFIX, "")) : null;
    if (!node?.isOperatorNode || node.args.length !== 2) return null;
    const [a, b] = node.args;
    if (node.op === "^") {
      const base = unitTex(a);
      const power = unwrap(b);
      // 指数は数だけ（文字列をそのまま TeX に入れない）
      const numberOf = (n: any): number | null => (n?.isConstantNode && typeof n.value === "number" ? n.value : null);
      const negated = power?.isOperatorNode && power.fn === "unaryMinus" ? numberOf(unwrap(power.args[0])) : null;
      const exponent = numberOf(power) !== null ? String(numberOf(power)) : negated !== null ? `-${negated}` : null;
      return base !== null && exponent !== null ? `${base}^{${exponent}}` : null;
    }
    if (node.op !== "*" && node.op !== "/") return null;
    const left = unitTex(a);
    const right = unitTex(b);
    if (left === null || right === null) return null;
    if (node.op === "*") return `${left}\\,${right}`;
    // 分母が掛け算なら括弧で囲む（J/(mol K)）
    const inner = unwrap(b);
    return `${left}/${inner?.isOperatorNode && inner.op === "*" ? `(${right})` : right}`;
  });
  /** 数に単位が付いた量（`4.209 g/cm^3`）なら、数と単位。そうでなければ null */
  const quantity = remember((raw: any): { number: string; unit: string } | null => {
    const node = unwrap(raw);
    if (!node?.isOperatorNode || node.args.length !== 2 || (node.op !== "*" && node.op !== "/")) return null;
    const [a, b] = node.args;
    const unit = unitTex(b);
    if (unit === null) return null;
    const left = unwrap(a);
    if (left?.isConstantNode && typeof left.value === "number") {
      if (node.op !== "*" || !node.implicit) return null;
      return { number: numberTex(math, left.value), unit };
    }
    const head = quantity(a);
    if (!head) return null;
    const inner = unwrap(b);
    const wrapped = node.op === "/" && inner?.isOperatorNode && inner.op === "*" ? `(${unit})` : unit;
    return { number: head.number, unit: node.op === "*" ? `${head.unit}\\,${wrapped}` : `${head.unit}/${wrapped}` };
  });
  /**
   * 式の終わりに付いた量（`x * 1 mm^2/s` の `1 mm^2/s`）。数のすぐ後ろの単位は掛け算より先に
   * まとまるので、構文木では `(x * (1 mm^2)) / s` と分かれている。これを 1 つの量に戻す
   */
  const tail = remember((raw: any): { head: any | null; number: string; unit: string } | null => {
    const whole = quantity(raw);
    if (whole) return { head: null, ...whole };
    if (!raw?.isOperatorNode || raw.args.length !== 2 || (raw.op !== "*" && raw.op !== "/")) return null;
    const [a, b] = raw.args;
    if (raw.op === "*" && !raw.implicit) {
      const q = quantity(b);
      if (q) return { head: a, ...q };
    }
    const unit = unitTex(b);
    const before = unit === null ? null : tail(a);
    if (!before || before.head === null) return null;
    const inner = unwrap(b);
    const wrapped = raw.op === "/" && inner?.isOperatorNode && inner.op === "*" ? `(${unit})` : unit;
    return { ...before, unit: raw.op === "*" ? `${before.unit}\\,${wrapped}` : `${before.unit}/${wrapped}` };
  });
  const text = (node: any): string | null => (node?.isConstantNode && typeof node.value === "string" ? node.value : null);
  /** 表の列・セルを読む式なら「表.列」の形 */
  const readTex = (node: any): string | null => {
    if (node?.isFunctionNode) {
      const fn = node.fn?.name;
      const args: (string | null)[] = node.args.map(text);
      if ((fn === "col" || fn === "column") && args.length === 2 && args[0] !== null && args[1] !== null) {
        return hideTable && readsAsName(args[1]) ? `\\text{${escapeText(args[1])}}` : `\\text{${escapeText(args[0])}}.\\text{${escapeText(args[1])}}`;
      }
      if (fn === "cell" && args.length === 3 && args.every((a) => a !== null)) {
        const column = `\\text{${escapeText(args[2]!)}}_{\\text{${escapeText(args[1]!)}}}`;
        return hideTable && readsAsName(args[2]!) ? column : `\\text{${escapeText(args[0]!)}}.${column}`;
      }
    }
    if (node?.isAccessorNode && node.object?.isAccessorNode && node.object.object?.name === "table") {
      const table = text(node.object.index?.dimensions?.[0]);
      const column = text(node.index?.dimensions?.[0]);
      if (table !== null && column !== null) return hideTable && readsAsName(column) ? `\\text{${escapeText(column)}}` : `\\text{${escapeText(table)}}.\\text{${escapeText(column)}}`;
    }
    return null;
  };

  // 関数の括弧。波括弧で 1 つにまとめて、名前との間が空かないようにする
  const call = (args: string) => `{\\left(${args}\\right)}`;
  // 節ごとの結果を覚えておく。mathjs の既定の書き方（sqrt・abs など）は引数を 2 回ずつ TeX に
  // するので、覚えないと入れ子の深さに対して倍々に遅くなる（sqrt を 30 段重ねた 1 行で固まる）
  const done = new Map<unknown, string>();
  const options = {
    parenthesis: "keep",
    handler: (node: any): string | undefined => {
      const cached = done.get(node);
      if (cached !== undefined) return cached;
      const built = handle(node) ?? (typeof node._toTex === "function" ? (node._toTex(options) as string) : undefined);
      if (built !== undefined) done.set(node, built);
      return built;
    },
  };
  const tex = (node: any): string => node.toTex(options);
  /** その行の値そのもの（`x = [...]` の右辺、または式の全体） */
  const wholeValue = unwrap((root as any).isAssignmentNode ? (root as any).value : root);
  function handle(node: any): string | undefined {
    // オブジェクトは、キーの文字が mathjs の既定の書き方でそのまま TeX に入る。数式にしない
    if (node.isObjectNode) throw new Error("not typeset");
    if (node.isSymbolNode) {
      // 量の形にまとまらなかった単位（`to` の後ろの込み入った式など）も、立体で書く
      if (node.name.startsWith(UNIT_PREFIX)) return `\\mathrm{${unitNameTex(node.name.replace(UNIT_PREFIX, ""))}}`;
      return nameTex(node.name, greek);
    }
    if (node.isConstantNode) {
      if (typeof node.value === "string") return `\\text{“${escapeText(node.value)}”}`;
      if (typeof node.value === "number") return numberTex(math, node.value);
      return undefined;
    }
    // 式に直接書いた 1 列の値（`[300, 400, 500]`）は、書いたとおり横に並べる。mathjs の既定は縦の行列で、
    // 値の数だけ行が高くなる。途中を省くのは、その行の値そのものになる長い列だけ（全部の値が下の表に出る）。
    // 関数の引数や添字の相手になっている列は、省くと計算に使った値が見えなくなるので全部見せる
    if (node.isArrayNode && node.items.length > 0 && !node.items.some((item: any) => unwrap(item)?.isArrayNode)) {
      const items: string[] = node.items.map(tex);
      const shown = node === wholeValue && items.length > ARRAY_SHOWN_MAX ? [...items.slice(0, 3), "\\ldots", items[items.length - 1]] : items;
      return `\\left[${shown.join(",\\,")}\\right]`;
    }
    const read = readTex(node);
    if (read !== null) return read;
    if (node.isFunctionAssignmentNode) {
      const params = (node.params as string[]).map((p) => nameTex(p, greek)).join(",\\,");
      return `${nameTex(node.name, greek)}${call(params)}=${tex(unwrap(node.expr))}`;
    }
    if (node.isAssignmentNode && node.object?.isSymbolNode && !node.index) {
      return `${nameTex(node.object.name, greek)}=${tex(unwrap(node.value))}`;
    }
    // 近似を読む式は、関数の呼び出しの形にする（polyval(fit, T) → fit(T)）
    if (node.isFunctionNode && node.fn?.name === "polyval" && node.args.length === 2 && node.args[0]?.isSymbolNode) {
      return `${nameTex(node.args[0].name, greek)}${call(tex(unwrap(node.args[1])))}`;
    }
    if (node.isFunctionNode && typeof node.fn?.name === "string" && !OWN_TEX.has(node.fn.name)) {
      // 自分で定義した関数は変数と同じ書体、用意された関数（mean・polyfit）は立体で書く
      const name = defined.has(node.fn.name) ? nameTex(node.fn.name, greek) : `\\operatorname{${escapeText(node.fn.name)}}`;
      return `${name}${call(node.args.map((a: any) => tex(unwrap(a))).join(",\\,"))}`;
    }
    if (node.isOperatorNode && node.args.length === 2) {
      const q = tail(node);
      if (q) return `${q.head ? `${tex(q.head)}\\cdot` : ""}${q.number}\\,\\mathrm{${q.unit}}`;
      if (node.op === "/") return `\\frac{${tex(unwrap(node.args[0]))}}{${tex(unwrap(node.args[1]))}}`;
      if (node.op === "to") {
        const unit = unitTex(node.args[1]);
        if (unit !== null) return `${tex(node.args[0])}\\;\\to\\;\\mathrm{${unit}}`;
      }
    }
    return undefined;
  }
  // 右辺が数（と単位）だけか
  const value = unwrap((root as any).isAssignmentNode ? (root as any).value : root);
  const bare = value?.isOperatorNode && value.fn === "unaryMinus" ? unwrap(value.args[0]) : value;
  const literal = (bare?.isConstantNode && typeof bare.value === "number") || quantity(bare) !== null;
  // 分数を小さくしない（1 行に 1 つの式なので、本文に埋める大きさにする理由がない）
  const built = tex(root);
  // 知らない命令が混じった TeX は使わない（元の文字のまま見せる）。式の文字は他人が書いたものも
  // 入るので、こちらと mathjs が作るはずの命令だけを通す
  for (const m of built.matchAll(/\\([A-Za-z]+)/g)) if (!KNOWN_COMMANDS.has(m[1])) throw new Error("not typeset");
  return { tex: `\\displaystyle ${built}`, literal };
}

/** 1 行を構文木にする（エンジンと同じ読み方）。読めなければ null */
function parseLine(math: FormulaMath, raw: string, defined: Set<string>, unitsFirst: boolean): MathNode | null {
  try {
    const familiar = readFamiliar(raw, (name) => defined.has(name));
    if (familiar.ambiguousComma) return null;
    const normalized = normalizeUnitSymbols(familiar.text);
    return math.parse(
      unitsFirst
        ? protectUnits(math as unknown as Parameters<typeof protectUnits>[0], normalized, new Map([...defined].map((n) => [n, true])))
        : normalized,
    );
  } catch {
    return null;
  }
}

/** この計算が読む表の名前（出てきた順・重複なし） */
export function tablesRead(math: FormulaMath, source: string): string[] {
  const out = new Set<string>();
  for (const line of source.split("\n")) {
    if (line.trim() === "" || isCommentLine(line)) continue;
    // とても長い式は、構文木をたどるだけで深さの上限に当たる。その行は読まない（数式の見た目も文字になる）
    try {
      const node = parseLine(math, withoutComment(line), new Set(), false);
      node?.traverse((n: any) => {
        const table = tableReadBy(n);
        if (table !== null) out.add(table);
      });
    } catch {
      /* 読めない行は、表を読まない行として扱う */
    }
  }
  return [...out];
}

/** ソースの各行を、数式の見た目の 1 行にする */
export function formulaLines(math: FormulaMath, source: string, options: FormulaOptions = {}): FormulaLine[] {
  const lines = source.split("\n");
  const greek = options.greek ?? true;
  // 上で定義した名前だけを変数とみなす（下で定義される名前は、その行ではまだ単位）
  const defined = new Set<string>(options.defined ?? []);
  // 読む表が 1 つだけなら、式には列の名前だけを出す（表の名前は呼び出し側が 1 回だけ見せる）
  const hideTable = options.hideSingleTable === true && tablesRead(math, source).length === 1;
  return lines.map((line): FormulaLine => {
    const trimmed = line.trim();
    if (trimmed === "") return { kind: "blank" };
    if (isCommentLine(line)) return { kind: "note", text: trimmed.replace(/^(#|\/\/)\s*/, "") };
    const raw = withoutComment(line);
    const label = trailingComment(line);
    const d = definedBy(raw);
    let tex: string | null = null;
    let literal = false;
    try {
      const node = parseLine(math, raw, defined, options.unitsFirst === true);
      if (node === null) throw new Error("not typeset");
      // 関数の引数は、その式の中では変数
      const scope = new Set(defined);
      if ((node as any).isFunctionAssignmentNode) for (const p of (node as any).params as string[]) scope.add(p);
      if (d?.isFunction) scope.add(d.name);
      ({ tex, literal } = buildTex(math, node, scope, greek, hideTable));
    } catch {
      tex = null;
    }
    if (d) defined.add(d.name);
    return { kind: "formula", raw, tex, label, literal, isFunction: d?.isFunction ?? false };
  });
}
