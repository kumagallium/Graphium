// 表の見出しに書いた単位（`Resistivity (mΩ cm)`・`T / K`）を読む（純ロジック）
//
// 論文・装置の CSV・Excel では、単位を見出しに 1 回だけ書き、セルは数だけにする。
//
// 設計の決め事:
// - **読むのは、使い方を間違えたときにエラーか単位の表示で気付ける単位だけ**。次は数のまま残す:
//   - ℃・℉: mathjs は `R * T` の T を 25 のまま掛ける（298.15 にならない）
//   - 角度: `sin(x / 2 * pi / 180)` と手で直した式が、単位の無い、違う値を返す
//   - `(C)`（クーロンか摂氏か）・`(Mg)`（元素）・`(pH)` など、別の意味で書くことの多いもの
// - `試料 (A)`・`試料 (B)` や `値 (min)`・`値 (max)` のように、同じ名前に続く括弧が呼び分けなら、単位とみなさない
// - 読めないもの（`%`・`a.u.`・`10^20 cm^-3`）は、今までどおり単位の無い数

import type { MathJsInstance } from "mathjs";
import { ownGet } from "../../lib/own-table";
import { normalizeNfkc } from "../../lib/normalize-text";

/** ブロックの設定（props.units）の値。空は「見出しの単位を使わない」（この設定より前に作ったブロック） */
export const CALC_UNITS_HEADER = "header";

type Split = { base: string; unit: string };

const OPEN = "([（［";
const CLOSE = ")]）］";

/** 比の左に来る元素（`Na / K`）。`Tc / K`・`Tg / K` の Tc・Tg は温度の記号なので入れない */
const ELEMENT = /^(Li|Na|Mg|Al|Si|Cl|Ca|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Rb|Sr|Zr|Nb|Mo|Ag|Cd|In|Sn|Sb|Te|Cs|Ba|La|Ce|Hf|Ta|Pt|Au|Pb|Bi)$/;

/** 見出しを、名前と単位の書かれた部分に分ける。単位らしい部分が無ければ null */
function splitHeader(header: string): Split | null {
  const text = header.trim();
  if (text.length > 200) return null;
  if (CLOSE.includes(text[text.length - 1] ?? "\0")) {
    let depth = 0;
    for (let i = text.length - 1; i >= 0; i--) {
      if (CLOSE.includes(text[i])) depth++;
      else if (OPEN.includes(text[i]) && --depth === 0) {
        const base = text.slice(0, i).trim();
        const unit = text.slice(i + 1, -1).trim();
        if (base.endsWith("/")) break; // `κ / W/(m K)` の (m K)
        return base === "" || unit === "" ? null : { base, unit };
      }
    }
    if (depth !== 0) return null;
  }
  // `T / K`。空白の無い `S/N`・`Ca/P` は比のことが多いので読まない
  const slash = /^(.*?\S)\s+\/\s+(\S.*)$/.exec(text);
  if (!slash) return null;
  const unit = slash[2];
  // 1 文字の大文字は元素や量の記号と紛れる（`Ca / P`・`S / N`）。よく書く 3 つだけ
  if (/^[A-Z]$/.test(unit) && !/^[KVA]$/.test(unit)) return null;
  // 比や対（`Na / K`・`w / h`・`max / min`）
  if ((ELEMENT.test(slash[1]) && /^[A-Z]$/.test(unit)) || (/^[wldWLD]$/.test(slash[1]) && unit === "h") || /^(max|min|mean|avg)$/i.test(slash[1])) return null;
  return { base: slash[1], unit };
}

/** 別の意味で書くことの多い表記 */
const AMBIGUOUS = new Set(["C", "F", "H", "b", "B", "pH", "Mg", "Tm", "Th", "Ts", "pt", "at", "am", "as", "t", "in"]);

/**
 * 量の記号や元素記号を括弧に書いた見出し（`温度 (T)`・`体積 (V)`・`質量 (m)`）。同じ字の単位とは別のもの
 */
const SYMBOL_OF: Record<string, RegExp> = {
  m: /mass|weight|質量|重量|重さ/i,
  V: /volume|vanadium|体積|容積|容量|バナジウム/i,
  A: /area|absorb|sample|specimen|面積|吸光|試料|組成/i,
  W: /width|weight|tungsten|幅|重量|重さ|タングステン/i,
  N: /number|count|nitrogen|回数|個数|窒素/i,
  T: /temp|time|transmi|温度|透過/i,
  S: /seebeck|entropy|sul(f|ph)ur|area|sample|specimen|ゼーベック|エントロピ|硫黄|面積|試料/i,
  L: /length|distance|長さ|距離/i,
  h: /height|planck|humid|高さ|湿度/i,
  K: /potassium|equilib|modulus|カリウム|平衡|弾性/i,
  J: /flux|current|電流|流束/i,
  g: /gravit|factor|重力|因子/i,
  s: /entropy|spin|エントロピ|スピン/i,
};

/** mathjs の名前と違う、よくある表記 */
const ALIASES: Record<string, string> = { hr: "hour", hrs: "hour", Torr: "torr", Å: "angstrom" };

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/**
 * /\([^()]*\/[^()]*\)/ と同じ判定を 1 回の走査で返す（セルの文字は他人のノートから来る。
 * 正規表現は長さの 2 乗になる）
 */
function hasRatioInParens(text: string): boolean {
  let open = false;
  let slash = false;
  for (const c of text) {
    if (c === "(") {
      open = true;
      slash = false;
    } else if (c === ")") {
      if (open && slash) return true;
      open = false;
    } else if (c === "/") slash = true;
  }
  return false;
}

/** 単位の表記を mathjs の書き方（`W / (m K)`）にする。単位の形をしていなければ null */
export function unitExpression(written: string): string | null {
  if (AMBIGUOUS.has(written)) return null;
  // 分子に W があるか。置き換えのたびに分け直すと、長さの 2 乗になる
  const hasWatt = /W[^/]*$/.test(written.split("/")[0]);
  const superscripts = written.replace(/([⁺⁻]?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, sign: string, d: string) => `^${sign === "⁻" ? "-" : ""}${[...d].map((c) => SUPERSCRIPT.indexOf(c)).join("")}`);
  const text = normalizeNfkc(superscripts)
    .replace(/[−–]/g, "-")
    .replace(/Ω/g, "ohm")
    .replace(/μ/g, "u")
    .replace(/[·⋅∙・*×]/g, " ")
    // 空白を省いた書き方。W/mK は W/(m K) のこと（ミリケルビンではない）
    .replace(/ohm(?=c?m\b)/g, "ohm ")
    .replace(/\/\s*(\(?)(k?g|mol|c?m)K(?![A-Za-z])/g, (whole, open: string, u: string) => (u !== "m" || hasWatt ? `/${open}${u} K` : whole))
    .replace(/\/\s*(\(?)Vs(?![A-Za-z])/g, "/$1V s")
    // `mΩ-cm`・`uV.K-1` のつなぎ
    .replace(/([A-Za-z])[-.](?=[A-Za-z])/g, "$1 ");
  // 熱伝導率のほかの `/mK` は、ミリケルビンか m·K か決められない
  if (/\/\s*\(?mK(?![A-Za-z])/.test(text)) return null;
  const segments = text.split("/").map((s) => s.trim());
  // 割る側は、続いた全体が分母（`W/m K` は W/(m K)）。括弧は、分母・分子のまるごとを囲むものだけ
  const joined = hasRatioInParens(text) ? null : segments.map((s) => (/^\(.*\)$/.test(s) ? s.slice(1, -1) : s));
  if (!joined) return null;
  const parts: string[][] = [];
  for (const [i, segment] of joined.entries()) {
    if (i === 0 && segments.length > 1 && segment === "1") {
      parts.push([]);
      continue;
    }
    const tokens: string[] = [];
    for (const raw of segment.split(/\s+/)) {
      // 指数の `^` は省ける。正の指数は長さだけ（`cm2`）。`H2`・`N2` を単位にしない
      const m = /^([A-Za-zÅ]+)(?:\^?(-\d)|\^(\d)|(?<=^[cmnuk]?m)(\d))?$/.exec(raw);
      if (!m || (tokens.length > 0 && AMBIGUOUS.has(m[1]) && m[1] !== "F" && m[1] !== "H" && m[1] !== "C")) return null;
      const power = m[2] ?? m[3] ?? m[4];
      tokens.push(`${ownGet(ALIASES, m[1]) ?? m[1]}${power ? `^${power}` : ""}`);
    }
    parts.push(tokens);
  }
  const top = parts[0];
  const bottom = parts.slice(1).flat();
  if (top.length === 0) return bottom.map((u) => (u.includes("^") ? u.replace(/\^(-?)(\d)$/, (_, s: string, d: string) => `^${s ? "" : "-"}${d}`) : `${u}^-1`)).join(" ") || null;
  return bottom.length === 0 ? top.join(" ") : `${top.join(" ")} / ${bottom.length > 1 ? `(${bottom.join(" ")})` : bottom[0]}`;
}

/** 大きな接頭辞を付けて書く単位。ほか（`Tg`・`TC`・`Ms`・`MA`）は、単独なら量の記号や略語（`MS/m`・`MA/cm2` は単位） */
const LARGE_PREFIXES: Record<string, RegExp> = { M: /^(Pa|Hz|J|W|eV|ohm|V|N)$/, G: /^(Pa|Hz|J|W|eV|ohm)$/, T: /^(Pa|Hz|W|ohm)$/ };

/** 普段の表で使わない大きさ（エクサ・アト・デカなど）。元素記号や略語が単位に化けるのを防ぐ */
const PREFIXES = new Set(["", "f", "p", "n", "u", "m", "c", "k", "M", "G", "T", "milli", "micro", "nano", "kilo", "mega", "giga"]);

type UnitLike = {
  dimensions: number[];
  units: { unit: { name: string }; prefix: { name: string } }[];
  equalBase: (other: unknown) => boolean;
  /** 基本の単位にそろえた大きさ */
  value: number;
};

/** その単位で測る量の名前があれば、記号ではなく単位（`試料電流 (A)`・`平衡温度 (K)`） */
const QUANTITY_OF: Record<string, RegExp> = {
  m: /length|distance|height|thick|depth|width|diameter|長さ|距離|高さ|厚|深さ|幅|径/i,
  V: /volt|potential|bias|電圧|電位/i,
  A: /current|電流/i,
  W: /power|電力|出力|仕事率/i,
  N: /force|load|荷重|力/i,
  T: /field|flux|磁場|磁束|磁界/i,
  S: /conduct|コンダクタンス|導電/i,
  L: /volume|体積|容積|容量/i,
  h: /time|duration|時間/i,
  K: /temp|温度/i,
  J: /energy|heat|work|エネルギ|熱量|仕事/i,
  g: /mass|weight|質量|重量|重さ/i,
  s: /time|duration|時間/i,
};

/** 見出しや呼び名に書かれた単位（mathjs の書き方）。使わない単位・読めないものは null */
export function writtenUnit(math: MathJsInstance, text: string): string | null {
  const split = splitHeader(text);
  // 単位の所に書かれた文字は利用者のもの。"constructor" などで継承したものを引かない（引くと .test が無くて落ちる）
  const expression =
    split && (ownGet(QUANTITY_OF, split.unit)?.test(split.base) || !ownGet(SYMBOL_OF, split.unit)?.test(split.base))
      ? unitExpression(split.unit)
      : null;
  if (!expression) return null;
  try {
    const unit = math.unit(1, expression) as unknown as UnitLike;
    // 並びは MASS … ANGLE, BIT。角度と情報量を含む単位は使わない
    if (unit.dimensions.slice(7).some((d) => d !== 0)) return null;
    if (unit.units.some((u) => /^(deg|celsius|fahrenheit|rankine)/i.test(u.unit.name) || /^(rad|grad|cycle|arcsec|arcmin|sr|steradian)/i.test(u.unit.name) || !PREFIXES.has(u.prefix.name) || (unit.units.length === 1 && ownGet(LARGE_PREFIXES, u.prefix.name)?.test(u.unit.name) === false))) return null;
    return expression;
  } catch {
    return null;
  }
}

/** 1 つの表の見出しから、使う単位を決める（見出し → 単位） */
export function headerUnitsOf(math: MathJsInstance, headers: readonly string[]): Map<string, string> {
  const groups = new Map<string, { header: string; written: string; unit: string | null }[]>();
  for (const header of headers) {
    const split = splitHeader(header);
    if (!split) continue;
    const group = groups.get(split.base) ?? [];
    group.push({ header, written: split.unit, unit: writtenUnit(math, header) });
    groups.set(split.base, group);
  }
  const out = new Map<string, string>();
  for (const group of groups.values()) {
    // 同じ名前が並ぶときは、全部が単位で、1 文字の大文字の呼び分け（A・B）でもないときだけ単位
    const labels = group.length > 1 && (group.some((g) => g.unit === null && !isTemperature(g.written)) || group.every((g) => /^[A-Z]$/.test(g.written)));
    if (labels) continue;
    for (const g of group) if (g.unit) out.set(g.header, g.unit);
  }
  return out;
}

/** `温度 (K)` と `温度 (℃)` が並ぶ表では、K のほうは単位として使う */
const isTemperature = (written: string) => /^(℃|°\s*[CF]|deg[CF])$/.test(written);

/** 2 つの単位が同じ大きさの同じ量か */
export function sameUnit(math: MathJsInstance, a: string, b: string): boolean {
  try {
    const x = math.unit(1, a) as unknown as UnitLike;
    const y = math.unit(1, b) as unknown as UnitLike;
    return x.equalBase(y) && Math.abs(x.value / y.value - 1) < 1e-9;
  } catch {
    return false;
  }
}

/** 単位を別に見せるときの名前。書かれた単位が、見せる単位と同じなら外す（`抵抗率 (mΩ cm)` → `抵抗率`） */
export function nameWithoutUnit(math: MathJsInstance, text: string, shown: string): string {
  const written = shown === "" ? null : writtenUnit(math, text);
  return written && sameUnit(math, written, shown) ? splitHeader(text)!.base : text;
}

type UnitTerm = { unit: { name: string }; prefix: { name: string }; power: number };

/** 同じ単位どうしをまとめた表記（`(K J) / (mol K)` → `J / mol`）。値の大きさは変わらない */
export function mergedUnits(unit: unknown): string {
  const copy = (unit as { clone: () => { units: UnitTerm[]; formatUnits: () => string } }).clone();
  const terms = new Map<string, UnitTerm>();
  for (const u of copy.units) {
    const key = `${u.prefix.name} ${u.unit.name}`;
    terms.set(key, { ...u, power: (terms.get(key)?.power ?? 0) + u.power });
  }
  copy.units = [...terms.values()].filter((u) => Math.abs(u.power) > 1e-12);
  return copy.formatUnits();
}
