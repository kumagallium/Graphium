// 計算ブロックの式を、見慣れた書き方のまま読むための決まり（純ロジック）
//
// 論文・Excel・日本語入力から写した式には、×・÷・√・全角の数字・桁区切り・上付きの指数・
// 日本語の名前が混じる。保存する文字は変えず、構文解析に渡す直前にだけ読み替える。
//
// 設計の決め事:
// - **いま読めている式の値は変えない**。読み替えるのは、どれも元はエラーだった書き方だけ
// - 文字列（"…"・'…'。表名・列名）と注釈（# から行末）の中は変えない
// - 意味が 1 つに決まらないものは推測しない。エラーのまま残す:
//   全角の `：` `～`（比・およそ）、範囲の `–`、関数の引数の中の桁区切り、`±`

/** 日本語・韓国語の文字（正規表現の [ ] の中に置く。u フラグが要る） */
export const CJK_LETTER = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}々ー";

/** 名前の先頭に使える文字（同上）。ラテン文字の範囲にある × と ÷ は、演算の記号なので除く */
export const NAME_LETTER = `A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02AF\\u0370-\\u03FF${CJK_LETTER}`;

/** 名前（`rho`・`厚さ_1`）の形 */
export const NAME_PATTERN = `[${NAME_LETTER}][${NAME_LETTER}0-9]*`;

const VARIABLE_NAME = new RegExp(`^${NAME_PATTERN}$`, "u");

/** 変数の名前として使えるか（長さは見ない） */
export function isVariableName(name: string): boolean {
  return VARIABLE_NAME.test(name);
}

const HAS_CJK = new RegExp(`[${CJK_LETTER}]`, "u");
const CJK_CHAR = new RegExp(`^[${CJK_LETTER}]$`, "u");

/** 日本語・韓国語の 1 文字か（mathjs の名前の文字に足す分） */
export function isCjkNameChar(c: string): boolean {
  return CJK_CHAR.test(c);
}

/** 読み替えの対象にする行の長さ。共有ノートの極端に長い行で時間を使わない */
const LINE_MAX = 4000;
/** 1 行の √ の数の上限（1 つごとに行を組み直すため） */
const ROOTS_MAX = 50;

/** 文字列 1 つの代わりに置く印（私用領域の 1 文字） */
const STRING_MARK = "\uE000";

type Masked = { code: string; strings: string[]; comment: string };

/** 行を、式の部分（文字列は印に替える）・文字列・注釈に分ける */
function mask(line: string): Masked {
  const strings: string[] = [];
  let code = "";
  let i = 0;
  while (i < line.length && line[i] !== "#") {
    const c = line[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < line.length && line[j] !== c) j += line[j] === "\\" ? 2 : 1;
      strings.push(line.slice(i, j + 1));
      code += STRING_MARK;
      i = j + 1;
      continue;
    }
    code += c;
    i++;
  }
  return { code, strings, comment: line.slice(i) };
}

function unmask(code: string, { strings, comment }: Masked): string {
  let n = 0;
  return code.replace(/\uE000/g, () => strings[n++] ?? "") + comment;
}

/** 半角にする全角の文字: 英数字と、意味が変わらない記号だけ */
const FULL_WIDTH = /[\u3000０-９Ａ-Ｚａ-ｚ＿．，＋－＊／＝（）［］＾％]/g;

const halfWidthCode = (code: string) =>
  code.replace(FULL_WIDTH, (c) => (c === "\u3000" ? " " : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));

/**
 * 全角の英数字・記号・空白を半角にする（文字列と注釈の中は除く）。
 * **長さは変えない**ので、行の中の位置をそのまま使える
 */
export function toHalfWidth(line: string): string {
  if (!/[\u3000\uFF01-\uFF5E]/.test(line) || line.includes(STRING_MARK)) return line;
  const masked = mask(line);
  return unmask(halfWidthCode(masked.code), masked);
}

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const NUMBER = String.raw`(?:\d+(?:\.\d*)?|\.\d+)`;

/**
 * `1.5 × 10^-3` を 1 つの数として読む形。前の数が、名前の途中（`ρ1`）・指数（`a^2`・`1e-2`）・√ の中なら当てない
 * （そのときの × は、ふつうの掛け算になる）
 */
const POWER_OF_TEN = new RegExp(
  String.raw`(?<![\d.${NAME_LETTER}]|[eE][-+]|\^\s*(?:[-+]\s*)?|√\s*)(${NUMBER})(\s*[×✕]\s*|\s+x\s+)10\s*\^\s*(?:([-+]?\d+)|\(\s*([-+]?\d+)\s*\))(?![\d.]|\s*\^)`,
  "gu",
);

/**
 * 名前の並びを `·` でつないだ分母（`J/mol·K`）。論文の読み方どおり、つながった全体が分母。
 * 指数は整数だけ。後ろに別の累乗・階乗・括弧・`·` が続く形には当てない
 */
const UNIT = String.raw`${NAME_PATTERN}(?:\^-?\d+)?`;
const DOTTED_DENOMINATOR = new RegExp(String.raw`/\s*(${UNIT}(?:\s*[·⋅∙]\s*${UNIT})+)(?!\s*[\^!(·⋅∙]|[${NAME_LETTER}\d.])`, "gu");
/** まとめきれなかった、`/` より後ろの `·`。どこまでが分母か決められないので、読み替えずエラーに残す */
const DOT_AFTER_SLASH = /\/[^+=,;]*[·⋅∙]/;

/**
 * 桁区切りの `,` を外す。関数の引数・列の並びの中では、区切りの `,` と見分けられないので触らず、
 * あったことだけを返す
 */
function dropThousands(code: string): { code: string; ambiguous: boolean } {
  if (!/\d,\d{3}/.test(code)) return { code, ambiguous: false };
  const pattern = new RegExp(String.raw`(?<![\d.,${NAME_LETTER}])\d{1,3}(?:,\d{3})+(?!\d|,\d)`, "uy");
  let out = "";
  let ambiguous = false;
  /** 開いている括弧ごとに、ただのまとまり（関数の引数や列の並びでない）か */
  const grouping: boolean[] = [];
  let outside = 0;
  let previous = "";
  for (let i = 0; i < code.length; ) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") {
      const plain = c === "(" && (previous === "" || "=;+-*/^×✕÷·⋅∙√(".includes(previous));
      grouping.push(plain);
      if (!plain) outside++;
    } else if (c === ")" || c === "]" || c === "}") {
      if (grouping.pop() === false) outside--;
    } else if (c >= "0" && c <= "9") {
      pattern.lastIndex = i;
      const m = pattern.exec(code);
      if (m) {
        out += outside === 0 ? m[0].replace(/,/g, "") : m[0];
        if (outside > 0) ambiguous = true;
        previous = "0";
        i += m[0].length;
        continue;
      }
    }
    if (c.trim() !== "") previous = c;
    out += c;
    i++;
  }
  return { code: out, ambiguous };
}

const ROOT_OPERAND = new RegExp(`^(?:${NUMBER}(?:[eE][-+]?\\d+)?|${NAME_PATTERN})?`, "u");

/** `√2`・`√(a + b)`・`√f(x)`・`√a²` を `sqrt(…)` にする。掛かる相手が無い √ は残す（エラーになる） */
function rootsToSqrt(code: string): string {
  if ((code.match(/√/g) ?? []).length > ROOTS_MAX) return code;
  let text = code;
  // 後ろから直すと、`√√16` の内側が先に片付く
  for (let at = text.lastIndexOf("√"); at >= 0; at = text.lastIndexOf("√")) {
    const rest = text.slice(at + 1).trimStart();
    const operand = ROOT_OPERAND.exec(rest)?.[0] ?? "";
    let end = operand.length;
    if (rest[end] === "(" && !/^[\d.]/.test(operand)) {
      let depth = 0;
      let j = end;
      for (; j < rest.length; j++) {
        if (rest[j] === "(") depth++;
        else if (rest[j] === ")" && --depth === 0) break;
      }
      if (j >= rest.length) return code;
      end = j + 1;
    }
    if (end === 0) return code;
    // 上付きの指数は、紙の上の見た目どおり根号の中
    end += /^[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/.exec(rest.slice(end))?.[0].length ?? 0;
    text = `${text.slice(0, at)}sqrt(${rest.slice(0, end)})${rest.slice(end)}`;
  }
  return text;
}

/** 関数の定義（`f(x) = …`）の引数に、その名前があるか */
function isParameter(code: string, name: string): boolean {
  const params = new RegExp(`(?:^|;)\\s*${NAME_PATTERN}\\s*\\(([^()]*)\\)\\s*=(?!=)`, "u").exec(code)?.[1];
  return params !== undefined && params.split(",").some((p) => p.trim() === name);
}

export type FamiliarLine = {
  /** mathjs の書き方にした行 */
  text: string;
  /** 読み替えた行の、関数の引数や列の並びの中に、桁区切りに見える `,` がある（値の区切りと見分けられない） */
  ambiguousComma: boolean;
};

/**
 * 見慣れた書き方を、mathjs の書き方にする。
 * isDefined は、その行までに変数として決まっている名前か（`5 x 10^3` の x が変数なら掛ける記号とみなさない）
 */
export function readFamiliar(line: string, isDefined: (name: string) => boolean): FamiliarLine {
  const asIs = { text: line, ambiguousComma: false };
  if (line.length > LINE_MAX || line.includes(STRING_MARK)) return asIs;
  const masked = mask(line);
  // 読み替えるものが無い、ふつうの式
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F\uE000]*$/.test(masked.code) && !/\d,\d{3}|\d\s+x\s+10/.test(masked.code)) return asIs;

  const half = halfWidthCode(masked.code).replace(/−/g, "-");
  // 同じ行の中で決めた x（`x = 2; 5 x 10^3`）も変数
  const xIsVariable = isDefined("x") || isParameter(half, "x") || /(?:^|;)\s*x\s*=(?!=)/.test(half);
  const { code: joined, ambiguous } = dropThousands(half);
  const superscripts = joined.replace(/10([⁺⁻]?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, sign: string, digits: string) => `10${powerOf(sign, digits)}`);
  const scientific = superscripts.replace(POWER_OF_TEN, (whole, n: string, sign: string, a?: string, b?: string) =>
    sign.trim() === "x" && xIsVariable ? whole : `${n}e${a ?? b}`,
  );
  const grouped = rootsToSqrt(scientific)
    .replace(/([⁺⁻]?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, sign: string, digits: string) => powerOf(sign, digits))
    .replace(DOTTED_DENOMINATOR, (_, names: string) => `/(${names.replace(/\s*[·⋅∙]\s*/g, "*")})`)
    .replace(/÷/g, "/");
  const code = grouped.replace(DOT_AFTER_SLASH.test(grouped) ? /[×✕]/g : /[×✕·⋅∙]/g, "*");
  // 今までも読めていた `y = max(1,200)` には何も言わない。元はエラーだった行だけ、区切りの読み違いを止める
  const wasError = code !== masked.code || HAS_CJK.test(masked.code);
  return { text: unmask(code, masked), ambiguousComma: ambiguous && wasError };
}

function powerOf(sign: string, digits: string): string {
  return `^${sign === "⁻" ? "-" : ""}${[...digits].map((d) => SUPERSCRIPT.indexOf(d)).join("")}`;
}

/** 式の中（文字列・注釈を除く）に ± があるか */
export function hasPlusMinus(line: string): boolean {
  return line.includes("±") && mask(line).code.includes("±");
}
