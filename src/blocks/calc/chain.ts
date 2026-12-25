// 計算ブロックの間で変数を受け渡す（純ロジック）
//
// 決まり:
// - 受け渡すのは props.scope が "note" のブロックどうしだけ。それより前に作ったブロック（空）は
//   閉じたまま（ほかの計算の変数が急に見えると、同じ名前の単位や未定義の行の値が変わるため）
// - 向きは、文書の上から下へだけ。同じ名前が 2 つあれば、すぐ上にあるほうが勝つ
// - 下のブロックは、上のブロックの「要る行」を自分の式の前に置いて、まとめて評価する。
//   実行の順番というものが無く、上を直せば下も必ず変わる
// - 要る行だけにするのは、関係のない大きな計算や、関係のない行のエラーを持ち込まないため

import { CALC_UNITS_HEADER } from "./header-unit";
import { NAME_PATTERN, toHalfWidth } from "./familiar";
import { quotedSpans } from "./quoted";

export const CALC_SCOPE_NOTE = "note";

/** 受け渡しに参加している計算ブロック（文書の順） */
export type CalcSource = { id: string; name: string; source: string; /** 表の見出しの単位を使うブロック */ headerUnits?: true };

/** 上から借りる 1 行。どのブロックの行かを、元へ移動するために持つ */
export type BorrowedLine = { blockId: string; line: string; /** 元のブロックが見出しの単位を使う（借りた先でも同じ読み方で計算する） */ headerUnits?: true };

/** 文書の中の、受け渡しに参加している計算ブロックを文書の順に集める（カラムや子の中も見る） */
export function collectCalcSources(blocks: any[]): CalcSource[] {
  const out: CalcSource[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (b?.type === "calc" && b.props?.scope === CALC_SCOPE_NOTE && typeof b.id === "string") {
        out.push({ id: b.id, name: String(b.props.name ?? ""), source: String(b.props.source ?? ""), ...(b.props.units === CALC_UNITS_HEADER ? { headerUnits: true as const } : {}) });
      }
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

const NAME = new RegExp(NAME_PATTERN, "gu");
/**
 * 行が作る名前（`x = …`・`f(a) = …`・`x[2] = …`）。
 * 空白の繰り返しを 2 つ隣り合わせない（長い空白の行で、長さの 2 乗の時間がかかる）
 */
const DEFINES = new RegExp(`^\\s*(${NAME_PATTERN})\\s*(?:(?:\\([^()]*\\)|\\[[^\\]]*\\])\\s*)?=(?!=)`, "u");

/** 文字列（表名・列名）と注釈を除いた、行に出てくる名前 */
function namesIn(line: string): string[] {
  if (line.trimStart().startsWith("//")) return [];
  const text = toHalfWidth(line);
  let code = "";
  let done = 0;
  for (const [from, to] of quotedSpans(text, "\"'")) {
    code += `${text.slice(done, from)} `;
    done = to;
  }
  return (code + text.slice(done)).match(NAME) ?? [];
}

/**
 * source を計算するのに要る、上のブロックの行（上から順）。
 * 下から順にさかのぼり、要る名前を作っている行と、その行が使う名前をたどる。
 * 同じ名前を作る行は全部入れる（`x = x + 1` のような積み上げも、書いたとおりの順で効く）
 */
export function borrowedLines(above: readonly CalcSource[], source: string): BorrowedLine[] {
  const needed = new Set(source.split("\n").flatMap(namesIn));
  const out: BorrowedLine[] = [];
  for (const block of [...above].reverse()) {
    for (const line of block.source.split("\n").reverse()) {
      const name = DEFINES.exec(toHalfWidth(line))?.[1];
      if (!name || !needed.has(name)) continue;
      for (const n of namesIn(line)) needed.add(n);
      out.push({ blockId: block.id, line, ...(block.headerUnits ? { headerUnits: true as const } : {}) });
    }
  }
  return out.reverse();
}

/** 自分より上にあるブロック。まだ一覧に載っていなければ null */
export function sourcesAbove(sources: readonly CalcSource[], blockId: string): CalcSource[] | null {
  const at = sources.findIndex((s) => s.id === blockId);
  return at < 0 ? null : sources.slice(0, at);
}

/** 行の右の注釈（`k = … # 熱伝導率` の「熱伝導率」）。文字列（表名・列名）の中の # は数えない */
export function trailingComment(line: string): string | undefined {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(i + 1).trim() || undefined;
  }
  return undefined;
}

/** 行が作る名前と、それが関数の定義か（`f(a) = …`）。名前を作らない行は null */
export function definedBy(line: string): { name: string; isFunction: boolean } | null {
  const text = toHalfWidth(line);
  const m = DEFINES.exec(text);
  if (!m) return null;
  return { name: m[1], isFunction: /^\s*[^\s(=]+\s*\(/.test(text) };
}

/** 文字列（表名・列名）と注釈を除いた、行に出てくる名前（出てきた順・重複あり） */
export function namesInLine(line: string): string[] {
  return namesIn(line);
}
