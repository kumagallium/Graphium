// @shikijs/langs-precompiled の Python の文法の直し（4.5.0 で確認）
//
// 元の文法の docstring は「始まりと同じ引用符で終わる」（end が後方参照 \1）。事前変換で
// この後方参照が「決して当たらない (?!)」に置き換わっていて、docstring が閉じず、
// 関数やモジュールの先頭の """…""" より後ろが全部文字列の色になる。
// 終わりが (?!) になった docstring の規則だけを、引用符ごとの規則（''' と """、' と "）に分けて差し替える。
// 直った版に上げたら、ここは当たる規則が無くなるだけで害は無い（docstring の後ろの色は shiki-python-fix.test.ts で確かめる）。

import type { LanguageRegistration } from "@shikijs/types";

type Pattern = { begin?: RegExp; end?: RegExp; [k: string]: unknown };
type LangLike = { name?: string; repository?: Record<string, { patterns?: Pattern[] } & Record<string, unknown>> } & Record<string, unknown>;

/** 決して当たらない終わり（後方参照が失われた印） */
const NEVER = "((?!))";

/** docstring の 1 規則 → 引用符ごとの規則（直す必要が無ければそのまま） */
function splitByQuote(p: Pattern): Pattern[] {
  const begin = p.begin?.source;
  const end = p.end?.source;
  if (!begin || !end || !end.startsWith(NEVER)) return [p];
  const rest = end.slice(NEVER.length); // 単一行の docstring は "|(\n)" が続く
  const flags = p.end!.flags;
  const quotes = begin === `('''|""")` ? ["'''", '"""'] : begin === `(["'])` ? ["'", '"'] : null;
  if (!quotes) return [p];
  return quotes.map((q) => ({
    ...p,
    begin: new RegExp(`(${q})`, p.begin!.flags),
    end: new RegExp(`(${q})${rest}`, flags),
  }));
}

/** Python の文法（langs-precompiled の default export の配列）を直したものを返す */
export function fixPythonDocstrings<T>(langs: T): T {
  if (!Array.isArray(langs)) return langs;
  return langs.map((lang: LangLike) => {
    const doc = lang?.repository?.docstring;
    if (lang?.name !== "python" || !doc?.patterns) return lang;
    return {
      ...lang,
      repository: { ...lang.repository, docstring: { ...doc, patterns: doc.patterns.flatMap(splitByQuote) } },
    };
  }) as T;
}

/** 直した Python の文法を読み込む（SHIKI_LANGS の python / py から使う） */
export async function loadFixedPython(): Promise<{ default: LanguageRegistration[] }> {
  const mod = await import("@shikijs/langs-precompiled/python");
  return { default: fixPythonDocstrings(mod.default) };
}
