// 出典照合の抜粋を原文と突き合わせるときの、表記のずれの吸収（サーバーの照合と、位置を解く側で共用）。
//
// PDF から取り出した文字には、行の区切りの空白や、語の途中のハイフンが残る。AI はそれをつないで写すので、
// 空白をまとめるだけの比較では、原文にある文を「無い」と取り違える。
//
// ここは「出典に書かれている」を決める関門なので、値や意味が変わりうるずれは吸収しない:
// - 大文字小文字（MPa と mPa、CO と Co）
// - [数字]（[110] のような面指数・区間と、参照番号を見分けられない）
// - 英数字どうしの間の空白（表の「12 34」と「1234」）
// - 末尾の句読点（「80。」が「800」の途中に当たる）
// 本文に控えた一節の照合（source-citations.ts の normalizeForPassageMatch）は、印を付けるかどうかを
// 決めるだけなので、これよりゆるい。混ぜて使わない。

import { normalizeNfkc } from "./normalize-text";

const DASH_RE = /[‐‑‒–—−]/;
/** 語をつなぐハイフン（マイナス・en / em ダッシュは値や句の区切りなので含めない） */
const HYPHEN_RE = /[-‐‑]/;
const LETTER_RE = /[A-Za-z]/;
const LOWER_RE = /[a-z]/;
const isAscii = (ch: string | undefined) => ch !== undefined && ch <= "~";

/** これより短い抜粋には、表記のずれの吸収を使わない（別の箇所に当たりやすい） */
export const FOLDED_QUOTE_MIN_CHARS = 8;

/**
 * NFKC と空白の圧縮を済ませた文字の並びから、表記のずれを除く。
 * kept[i] は、出力の i 文字目が入力の何文字目かを表す（元の位置へ戻すため）。
 */
export function foldQuoteChars(chars: string[]): { chars: string[]; kept: number[] } {
  const out: string[] = [];
  const kept: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    // 和文などに接する空白は、行の区切りの名残
    if (ch === " " && !(isAscii(chars[i - 1]) && isAscii(chars[i + 1]))) continue;
    const mapped = ch === "、" ? "," : ch === "。" ? "." : DASH_RE.test(ch) ? "-" : ch;
    // 欧文の語の途中のハイフン（"trans-former"・行末で分かれた "trans- former"）。
    // 1 文字どうし（"x-a"）は式かもしれないので残す
    if (HYPHEN_RE.test(ch) && LETTER_RE.test(chars[i - 1] ?? "") && LETTER_RE.test(chars[i - 2] ?? "")) {
      const next = chars[i + 1] === " " ? i + 2 : i + 1;
      if (LOWER_RE.test(chars[next] ?? "") && LOWER_RE.test(chars[next + 1] ?? "")) {
        i = next - 1;
        continue;
      }
    }
    out.push(mapped);
    kept.push(i);
  }
  return { chars: out, kept };
}

/** foldQuoteChars の文字列版（入力は NFKC と空白の圧縮を済ませたもの） */
export function foldQuoteText(normalized: string): string {
  return foldQuoteChars(Array.from(normalized)).chars.join("");
}

/** 抜粋の照合の基本の正規化（NFKC・連続空白の圧縮・trim） */
export function normalizeForQuoteMatch(s: string): string {
  return normalizeNfkc(s).replace(/\s+/g, " ").trim();
}

// 1 出典を続けて照合するため、直前の原文 1 件だけ正規化した結果を使い回す
let lastFolded: { source: string; text: string } | undefined;

/**
 * quote が原文に実在するか（正規化した上での部分一致）。
 * 見つからなければ、PDF の取り出しで入る表記のずれだけを吸収してもう一度見る。
 */
export function quoteAppearsInSource(quote: string, sourceText: string): boolean {
  const q = normalizeForQuoteMatch(quote);
  if (!q) return false;
  const source = normalizeForQuoteMatch(sourceText);
  if (source.includes(q)) return true;
  const folded = foldQuoteText(q);
  if (folded.length < FOLDED_QUOTE_MIN_CHARS) return false;
  if (lastFolded?.source !== source) lastFolded = { source, text: foldQuoteText(source) };
  return lastFolded.text.includes(folded);
}
