// 出典つきナレッジページ（トピック・問答・要約）の本文の引用 `[[source:<id>|<一節>]]`。
//
// - `<id>` は資料の id（ノート id・`pdf:<fileId>`・`url:<URL>` 等）
// - `|<一節>` は省略できる。その文が言い換えた資料の一節を、原文のまま控えたもの
//   （書いた AI に写させ、保存前に資料の文字と照らして、見つからない一節は外す）
// 一節の無い `[[source:<id>]]`（以前の本文・一節を控えない書き手）もそのまま読める。
// - `|?|<一節>` は「資料に見つからなかった一節」。AI が写した一節が資料の文字に無かったとき、
//   黙って消さずに印を付けて残す（読む人に見せ、出典照合で確かめる対象にする）。
//   印の付いた一節は、資料の位置へ開く手がかり（targetQuote）や出典照合の抜粋には使わない。

import { linearRegExp, sourceCitationStarts, wrappedCitationStarts } from "./linear-scan";
import { ownTable } from "./own-table";
import { normalizeNfkc } from "./normalize-text";

/**
 * 引用 1 つ。m[1] = id、m[2] = 一節（無ければ undefined）。
 * 一節の中には `]` や `|` が入ってよい（論文の一節の「[12]」や表の区切り）。一節が `]` で
 * 終わると `…[14]]]` のように `]` が 3 つ並ぶので、終わりの印は「後ろに `]` が続かない `]]`」とし、
 * その手前の `]` は一節に含める。`]]` を一節の途中に入れることはできない。
 */
export const SOURCE_CITATION_RE = linearRegExp(
  /\[\[source:([^\]|]+?)(?:\|((?:[^\]]|\](?=[^\]])|\](?=\]\](?!\])))*?))?\]\](?!\])/g,
  sourceCitationStarts,
);

export type SourceCitation = {
  /** 本文中の引用の文字列そのまま */
  raw: string;
  sourceId: string;
  /** 控えた一節（無ければ undefined。印 `?|` は外した中身） */
  passage?: string;
  /** 資料に見つからなかった一節か（`|?|<一節>`） */
  unverified?: boolean;
};

const UNVERIFIED_PREFIX = "?|";

/** 資料に見つからなかった一節の注記（ページの言語。無い言語は英語）。本文の引用の直後に
 *  灰色の文字で保存される。番号表示（citation-number-plugin）はこの文字を探して「*」に畳む */
export const UNVERIFIED_PASSAGE_NOTE: Record<string, string> = ownTable({
  ja: "（AI が写した一節が資料に見つからない）",
  en: " (the passage the AI copied isn't in the source)",
  ko: " (AI가 옮긴 구절이 자료에 없음)",
});

/** 番号表示で、References の下に置く「*」の注釈（注記と同じ言語の組） */
export const UNVERIFIED_PASSAGE_FOOTNOTE: Record<string, string> = ownTable({
  ja: "* AI が写した一節が、資料の文字に見つからなかった引用です。出典照合で確かめられます。",
  en: "* For this citation, the passage the AI copied isn't in the source. Source check can verify it.",
  ko: "* AI가 옮긴 구절이 자료에 없는 인용입니다. 출처 확인에서 검증할 수 있습니다.",
});

/** 正規表現の m[2]（一節の部分）を、一節と「見つからなかった」の印に分ける */
export function splitPassage(raw: string | undefined): { passage?: string; unverified?: boolean } {
  const t = raw?.trim();
  if (!t) return {};
  if (t.startsWith(UNVERIFIED_PREFIX)) {
    const p = t.slice(UNVERIFIED_PREFIX.length).trim();
    return p ? { passage: p, unverified: true } : {};
  }
  return { passage: t };
}

/** 本文中の引用をすべて取り出す（出てきた順） */
export function parseSourceCitations(text: string): SourceCitation[] {
  const out: SourceCitation[] = [];
  for (const m of text.matchAll(SOURCE_CITATION_RE)) {
    out.push({ raw: m[0], sourceId: m[1].trim(), ...splitPassage(m[2]) });
  }
  return out;
}

/** 引用の書き方をそろえる（一節が空なら付けない。unverified なら「見つからなかった」の印を付ける） */
export function formatSourceCitation(sourceId: string, passage?: string, unverified?: boolean): string {
  const p = passage ? sanitizePassage(passage) : "";
  if (!p) return `[[source:${sourceId}]]`;
  return unverified ? `[[source:${sourceId}|${UNVERIFIED_PREFIX}${p}]]` : `[[source:${sourceId}|${p}]]`;
}

/**
 * AI が一節のまわりに付けた余分な印を外す。無ければ undefined。
 * - 山かっこの囲み（`<一節>`）: 書き方の例 `[[source:<id>|<passage>]]` の山かっこまで写すモデルがある
 * - 末尾の余分な `]`（`[[source:id|一節]]]`）: 引用の終わりを 1 つ多く書くモデルがある
 * どちらも 2026-12-24 の測定で見つけた。閉じる側だけ落ちた形も外す。原文が `<` で始まることや
 * `]` で終わることもあるので、外すかどうかは呼び出し側が資料の文字と照らして決める。
 */
export function unwrapPassage(passage: string): string | undefined {
  // /^<*\s*([\s\S]*?)[\s>\]]*$/ の 1 つ目の組と同じものを、両端から 1 回ずつ読んで取る
  // （正規表現は、一節の途中に空白や `]` が長く並ぶと 2 乗の時間が掛かる。一節は AI の出力）
  let start = 0;
  while (start < passage.length && passage.charAt(start) === "<") start++;
  while (start < passage.length && PASSAGE_SPACE.test(passage.charAt(start))) start++;
  let end = passage.length;
  while (end > start && PASSAGE_TAIL.test(passage.charAt(end - 1))) end--;
  const bare = passage.slice(start, end);
  return bare && bare !== passage ? bare : undefined;
}
const PASSAGE_SPACE = /\s/;
const PASSAGE_TAIL = /[\s>\]]/;

/** 山かっこで囲んだ一節を `]` 1 つで閉じた引用。開始位置を先に絞る（閉じの無い開きが並んでも読み直さない） */
const WRAPPED_CITATION_RE = linearRegExp(/(\[\[source:[^\]|\n]+\|<[^<>\n]*>\])(?!\])/g, wrappedCitationStarts);

/**
 * 山かっこで囲んだ一節のあと、引用の終わりを `]` 1 つで閉じたもの（`[[source:id|<一節>]。`）を
 * `]]` に直す。そのままだと次の引用の終わりまでが 1 つの一節として読まれ、間の本文が隠れる。
 */
export function closeWrappedCitations(text: string): string {
  return text.replace(WRAPPED_CITATION_RE, "$1]");
}

/** 一節に入れられない文字列（引用の終わりの印 `]]`）を外し、空白を 1 つに畳む */
function sanitizePassage(passage: string): string {
  return passage.replace(/\]\]/g, " ").replace(/\s+/g, " ").trim();
}

/** 一節を外した本文（引用は `[[source:<id>]]` に戻す） */
export function stripCitationPassages(text: string): string {
  return text.replace(SOURCE_CITATION_RE, (_m, id: string) => `[[source:${id.trim()}]]`);
}

// ── 一節の照合 ──────────────────────────────────────────────────────────────
// 書いた AI が写した一節が、資料の文字に実在するかを確かめる（AI を使わない・何度やっても同じ結果）。
// 吸収するのは「同じ文字なのに表記が違う」ものだけ:
// - NFKC（全角半角・合字）・大文字小文字・空白と改行（PDF の行の区切り）
// - 句読点の全角半角（、，→ ,  。．→ .）
// - ハイフン・ダッシュの字形（‐ ‑ ‒ – — − → -）と、欧文の語の途中のハイフン
//   （PDF の行末で分かれた語 "trans-\nformer" を、AI はつないで "transformer" と書く）
// - 論文の参照番号（[8]・[3, 5]・[12–14]）。AI は一節を写すときに落としがち
// - 一節の末尾の句読点（原文の「…modes, while」を AI は「…modes.」で閉じる）
// 言い換え・「…」での省略・2 か所のつなぎ合わせは吸収しない（それを見つけるための照合）。

const DASHES_RE = /[‐‑‒–—−﹘﹣－]/g;

/** 一節の照合用の正規化 */
export function normalizeForPassageMatch(s: string): string {
  return normalizeNfkc(s)
    .replace(DASHES_RE, "-")
    .replace(/\[\s*\d+(?:\s*[,\-]\s*\d+)*\s*\]/g, "")
    .replace(/[、，]/g, ",")
    .replace(/[。．]/g, ".")
    .replace(/\s+/g, "")
    .toLowerCase()
    .replace(/([a-z])-(?=[a-z])/g, "$1");
}

/** 照合に使える最短の長さ（正規化後）。短い一節はどこにでも一致してしまうので、照合しない */
export const MIN_PASSAGE_MATCH_LENGTH = 8;

// 同じ資料に引用が何件も並ぶので、直前の資料の正規化だけを覚えて使い回す
let lastSourceText: string | null = null;
let lastNormalizedSource = "";

/** 一節が資料の文字に実在するか（正規化した上での部分一致）。短すぎる一節は false */
export function passageAppearsIn(passage: string, sourceText: string): boolean {
  const p = normalizeForPassageMatch(passage).replace(/(?<![.,;:!?])[.,;:!?]+$/, "");
  if (p.length < MIN_PASSAGE_MATCH_LENGTH) return false;
  if (sourceText !== lastSourceText) {
    lastNormalizedSource = normalizeForPassageMatch(sourceText);
    lastSourceText = sourceText;
  }
  return lastNormalizedSource.includes(p);
}
