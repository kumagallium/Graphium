// 本文に出てくる「用語集の語（トピックの題）」の位置を返す（純関数）。
//
// 規則の元: src/features/wiki/topic-mention-links.ts の buildMatchers。
// （題は NFKC にして末尾の括弧書きを 1 つ外す・3 文字未満と同じ語の重複は使わない・
//   ASCII は英数字の境界・それ以外は部分一致）
// 画面に印を出すため、ここではカタカナ語の境界と、元の本文の添字で位置を返す点を足している。
//
// 本文も NFKC にそろえてから照合する（全角英数・半角カタカナで書かれた語にも当てる）。
// 位置は元の本文の添字に戻して返す（foldText）。
//
// 題の中の空白は、本文で数や種類が違っても当てる（半角 2 つ・全角・改行なし空白など）。
// 英数字の題は空白が 1 つ以上要る（Bench rest は benchrest に当てない）。それ以外の題は空白が無くても当てる。
import { normalizeNfkc } from "../../lib/normalize-text";

export type Term = { id: string; title: string; excerpt?: string };
export type TermRange = { start: number; end: number; termId: string };

type Matcher = { id: string; length: number; lower: string; re: RegExp };

/** 語の正規化・重複除外・正規表現の用意を済ませた照合器（compileTerms で作る） */
export type CompiledTerms = { matchers: readonly Matcher[] };

const MIN_BASE_LENGTH = 3;
/** 語がカタカナ（長音を含む）だけでできているか */
const KATAKANA_ONLY = /^[ァ-ヺー]+$/;
/** カタカナ語の前後にあってはいけない字（半角カタカナも含める） */
const KATAKANA_CHAR = "[ァ-ヺーｦ-ﾟ]";

/** 濁点・半濁点（半角・結合）と結合文字。前の字とまとめて正規化する（ｶﾞ → ガ） */
const TRAILING_MARK = /[\u3099\u309A\uFF9E\uFF9F\p{M}]/u;

type Folded = {
  text: string;
  /** そろえた後の各文字（UTF-16 単位）が、元のどこから始まる字のものか。null は「そろえても同じ」 */
  starts: number[] | null;
  /** 同じく、元のどこで終わる字のものか */
  ends: number[] | null;
};

/** 本文を NFKC にそろえ、元の添字へ戻す表を付ける（ほとんどの本文はそろえても同じで、表は作らない） */
export function foldText(text: string): Folded {
  if (normalizeNfkc(text) === text) return { text, starts: null, ends: null };
  let out = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) ?? 0;
    let j = i + (cp > 0xffff ? 2 : 1);
    // 後ろに付く濁点・結合文字をまとめる
    while (j < text.length && TRAILING_MARK.test(text[j])) j++;
    const folded = normalizeNfkc(text.slice(i, j));
    for (let k = 0; k < folded.length; k++) {
      starts.push(i);
      ends.push(j);
    }
    out += folded;
    i = j;
  }
  return { text: out, starts, ends };
}

function baseOfTitle(title: string): string {
  return normalizeNfkc(title).replace(/(?<!\s)\s*\([^()]*\)\s*$/, "").trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function patternOf(base: string): string {
  const ascii = /^[\x20-\x7e]+$/.test(base);
  const escaped = base.split(/\s+/).map(escapeRegExp).join(ascii ? "\\s+" : "\\s*");
  if (ascii) return `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`;
  if (KATAKANA_ONLY.test(base)) return `(?<!${KATAKANA_CHAR})${escaped}(?!${KATAKANA_CHAR})`;
  return escaped;
}

// 段落ごとに呼ばれるので、同じ語の一覧からは照合器を 1 回だけ作る（一覧は書き換えずに渡し直す前提）
const cache = new WeakMap<Term[], CompiledTerms>();

export function compileTerms(terms: Term[]): CompiledTerms {
  const cached = cache.get(terms);
  if (cached) return cached;
  const entries = terms.map((t) => {
    const base = baseOfTitle(t.title);
    return { id: t.id, base, key: base.replace(/\s+/g, "").toLowerCase() };
  });
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.key, (count.get(e.key) ?? 0) + 1);
  const matchers: Matcher[] = [];
  for (const e of entries) {
    const length = [...e.base].length;
    if (length < MIN_BASE_LENGTH) continue;
    if ((count.get(e.key) ?? 0) > 1) continue;
    // lower は絞り込み用。空白を除いて比べる（candidateTerms とペア）
    matchers.push({ id: e.id, length, lower: e.key, re: new RegExp(patternOf(e.base), "giu") });
  }
  const out = { matchers };
  cache.set(terms, out);
  return out;
}

/**
 * 文書全体の文字に 1 回でも出うる語だけに絞る（大小無視の部分一致）。
 * 語が多くても、ブロックごとの照合は絞った少数で済ませるため。
 */
export function candidateTerms(fullText: string, compiled: CompiledTerms): CompiledTerms {
  const lower = foldText(fullText).text.replace(/\s+/g, "").toLowerCase();
  return { matchers: compiled.matchers.filter((m) => lower.includes(m.lower)) };
}

type FindOptions = { excludeIds?: ReadonlySet<string>; firstOnly?: boolean };

export function findTermRanges(text: string, terms: Term[], options: FindOptions = {}): TermRange[] {
  return findTermRangesCompiled(text, compileTerms(terms), options);
}

export function findTermRangesCompiled(
  text: string,
  compiled: CompiledTerms,
  options: FindOptions = {},
): TermRange[] {
  const { excludeIds, firstOnly = true } = options;
  if (!text) return [];
  const folded = foldText(text);
  const { starts, ends } = folded;
  const original = text;
  text = folded.text;

  const found: (TermRange & { length: number })[] = [];
  for (const m of compiled.matchers) {
    // 重複の判定のあとで外す（外したことで、同じ語のもう一方が使えるようにならないように）
    if (excludeIds?.has(m.id)) continue;
    for (const hit of text.matchAll(m.re)) {
      found.push({ start: hit.index, end: hit.index + hit[0].length, termId: m.id, length: m.length });
    }
  }

  // 長い語を先に置き、同じ長さなら先に出るほうを置く
  found.sort((a, b) => b.length - a.length || a.start - b.start);
  const used = new Uint8Array(text.length);
  const picked: TermRange[] = [];
  for (const { start, end, termId } of found) {
    // 置いた範囲は今の範囲以上の長さなので、両端を見れば重なりが分かる
    if (used[start] || used[end - 1]) continue;
    used.fill(1, start, end);
    picked.push({ start, end, termId });
  }
  picked.sort((a, b) => a.start - b.start);
  // そろえた本文の添字を、元の本文の添字へ戻す
  if (starts && ends) {
    for (const r of picked) {
      r.start = starts[r.start] ?? original.length;
      r.end = ends[r.end - 1] ?? original.length;
    }
  }

  if (!firstOnly) return picked;
  const seen = new Set<string>();
  return picked.filter((r) => {
    if (seen.has(r.termId)) return false;
    seen.add(r.termId);
    return true;
  });
}
