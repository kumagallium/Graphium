// 本文に出てくる「用語集の語（トピックの題）」の位置を返す（純関数）。
//
// 規則の元: src/features/wiki/topic-mention-links.ts の buildMatchers。
// （題は NFKC にして末尾の括弧書きを 1 つ外す・3 文字未満と同じ語の重複は使わない・
//   ASCII は英数字の境界・それ以外は部分一致）
// 画面に印を出すため、ここではカタカナ語の境界と、元の本文の添字で位置を返す点を足している。
//
// 試作の割り切り:
// - 本文は NFKC にしない（添字がずれるため）。語の側だけ正規化するので、全角英数の本文には当たらない。
// - 空白は詰めない。題と本文で空白の入れ方が違うと当たらない。
import { normalizeNfkc } from "../../lib/normalize-text";

export type Term = { id: string; title: string; excerpt?: string };
export type TermRange = { start: number; end: number; termId: string };

type Matcher = { id: string; length: number; re: RegExp };

const MIN_BASE_LENGTH = 3;
/** 語がカタカナ（長音を含む）だけでできているか */
const KATAKANA_ONLY = /^[ァ-ヺー]+$/;
/** カタカナ語の前後にあってはいけない字（半角カタカナも含める） */
const KATAKANA_CHAR = "[ァ-ヺーｦ-ﾟ]";

function baseOfTitle(title: string): string {
  return normalizeNfkc(title).replace(/(?<!\s)\s*\([^()]*\)\s*$/, "").trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function patternOf(base: string): string {
  const escaped = escapeRegExp(base);
  if (/^[\x20-\x7e]+$/.test(base)) return `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`;
  if (KATAKANA_ONLY.test(base)) return `(?<!${KATAKANA_CHAR})${escaped}(?!${KATAKANA_CHAR})`;
  return escaped;
}

// 段落ごとに呼ばれるので、同じ語の一覧からは照合器を 1 回だけ作る（一覧は書き換えずに渡し直す前提）
const cache = new WeakMap<Term[], Matcher[]>();

function buildMatchers(terms: Term[]): Matcher[] {
  const cached = cache.get(terms);
  if (cached) return cached;
  const entries = terms.map((t) => {
    const base = baseOfTitle(t.title);
    return { id: t.id, base, key: base.replace(/\s+/g, "").toLowerCase() };
  });
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.key, (count.get(e.key) ?? 0) + 1);
  const out: Matcher[] = [];
  for (const e of entries) {
    const length = [...e.base].length;
    if (length < MIN_BASE_LENGTH) continue;
    if ((count.get(e.key) ?? 0) > 1) continue;
    out.push({ id: e.id, length, re: new RegExp(patternOf(e.base), "giu") });
  }
  cache.set(terms, out);
  return out;
}

export function findTermRanges(
  text: string,
  terms: Term[],
  options: { excludeIds?: ReadonlySet<string>; firstOnly?: boolean } = {},
): TermRange[] {
  const { excludeIds, firstOnly = true } = options;
  if (!text) return [];

  const found: (TermRange & { length: number })[] = [];
  for (const m of buildMatchers(terms)) {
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

  if (!firstOnly) return picked;
  const seen = new Set<string>();
  return picked.filter((r) => {
    if (seen.has(r.termId)) return false;
    seen.add(r.termId);
    return true;
  });
}
