// 長い資料から、質問に関係する箇所を選ぶ（AI は呼ばない。手元の計算だけ）
//
// これまでは先頭から予算ぶんだけを渡していたので、修士論文のような長い資料では、
// 後ろに書いてあることを聞いても AI に届かなかった。
//
// - 冒頭は必ず入れる（題・要旨・目次があり、どの質問でも土台になる）
// - 残りは、質問の語がよく出る箇所から順に入れる（BM25。質問の語の切り方は全文検索と同じ）
// - 余りは資料全体から等間隔に入れる。「要約して」のように手がかりの語が無い質問や、
//   質問と資料の言語が違うときは、ここが主になる
// - 並びは資料の順のまま。飛ばした所には印を入れ、続いた文に見えないようにする

import { normalizeText, queryTerms } from "../lexical-search/tokenizer";
import { clampLexicalQuery } from "../wiki/retriever";
import { stripAttachmentSuffix } from "./attachment-suffix";

/** 1 かたまりの長さの目安（文字）。短いと前後の話が切れ、長いと入る箇所の数が減る */
const PIECE_CHARS = 800;
/** 冒頭に必ず割く割合 */
const HEAD_SHARE = 0.15;
/** 資料全体から等間隔に入れる分として残しておく割合 */
const SPREAD_SHARE = 0.1;
/** 隣のかたまりの点を足す重み（答えは、語が出た箇所のすぐ隣にあることが多い） */
const NEIGHBOR_WEIGHT = 0.3;
/** 飛ばした所の印と、末尾の印に見込む長さ */
const GAP_CHARS = 28;
/** これより小さい予算では選ぶ余地が無い（冒頭だけで埋まる） */
export const MIN_SELECT_BUDGET_CHARS = PIECE_CHARS * 2;
/** 探す語の数の上限。大きい資料ほど減らす（時間は「語の数 × 資料の長さ」に比例し、画面を止めるため） */
const MAX_TERMS = 80;
const MIN_TERMS = 8;
const TERM_SCAN_CHARS = 30_000_000;

const BM25_K1 = 1.2;
const BM25_B = 0.75;

type Piece = {
  start: number;
  end: number;
  /** 途中から始まるかたまりが属する、シート・スライドの見出し（`--- 名前 ---`）。無ければ空 */
  section: string;
};

export type SelectedPassages = {
  /** 資料の順に並べた本文（飛ばした所に印つき） */
  text: string;
  /** 印を除いた、渡している原文の長さ */
  usedChars: number;
};

/** 元の文字列での位置を保ったまま、段落・文の切れ目でかたまりに分ける */
function splitPieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + PIECE_CHARS);
    if (end < text.length) {
      // 後ろ半分の中で、改行 → 文末 → 空白の順に切れ目を探す
      const from = start + Math.floor(PIECE_CHARS / 2);
      const tail = text.slice(from, end);
      const newline = tail.lastIndexOf("\n");
      const sentence = Math.max(tail.lastIndexOf("。"), tail.lastIndexOf(". "), tail.lastIndexOf("．"));
      const space = tail.lastIndexOf(" ");
      const cut = newline >= 0 ? newline : sentence >= 0 ? sentence : space;
      if (cut >= 0) end = from + cut + 1;
      // サロゲートペアの途中では切らない
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
    }
    pieces.push({ start, end, section: "" });
    start = end;
  }
  // Excel・PowerPoint の本文は `--- シート名 ---` で区切られている（office-material-text.ts）。
  // 途中だけを渡すと、行が前のシートのものに見えるので、属する見出しを覚えておく
  const marks = [...text.matchAll(/^--- .{1,200} ---$/gm)];
  let m = 0;
  for (const p of pieces) {
    while (m < marks.length && marks[m].index < p.start) m++;
    if (m > 0 && marks[m]?.index !== p.start) p.section = marks[m - 1][0];
  }
  return pieces;
}

/**
 * 語が出てくる回数。資料の側は語に切らず、質問の語をそのまま探す
 * （数 MB の表でも画面を止めないため。語に切ると 6 万字で 0.5 秒ほどかかった）。
 * 英数字の語は、語の途中（fusion の中の ion）を数えない。
 */
function countTerm(haystack: string, term: string): number {
  const ascii = /^[\x21-\x7e]+$/.test(term);
  const isWord = (c: string | undefined) => c !== undefined && /[a-z0-9]/.test(c);
  let n = 0;
  for (let at = haystack.indexOf(term); at >= 0; at = haystack.indexOf(term, at + term.length)) {
    if (ascii && (isWord(haystack[at - 1]) || isWord(haystack[at + term.length]))) continue;
    n++;
  }
  return n;
}

/** 質問に対する各かたまりの点（BM25 ＋ 隣の点）。手がかりが無ければすべて 0 */
function scorePieces(text: string, pieces: readonly Piece[], query: string): number[] {
  const all = queryTerms(clampLexicalQuery(query));
  const maxTerms = Math.max(MIN_TERMS, Math.min(MAX_TERMS, Math.floor(TERM_SCAN_CHARS / text.length)));
  // 絞るときは長い語を残す（短い語ほど、どこにでも出てくる）
  const terms = all.length > maxTerms ? [...all].sort((a, b) => b.length - a.length).slice(0, maxTerms) : all;
  if (terms.length === 0) return pieces.map(() => 0);
  const counts: Map<string, number>[] = [];
  const lengths: number[] = [];
  const df = new Map<string, number>();
  for (const p of pieces) {
    const body = normalizeText(text.slice(p.start, p.end));
    const tf = new Map<string, number>();
    for (const term of terms) {
      const n = countTerm(body, term);
      if (n > 0) tf.set(term, n);
    }
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    counts.push(tf);
    lengths.push(body.length);
  }
  const n = pieces.length;
  const avg = lengths.reduce((a, b) => a + b, 0) / n || 1;
  const own = counts.map((tf, i) => {
    let score = 0;
    for (const [term, f] of tf) {
      const d = df.get(term) ?? 0;
      const idf = Math.log(1 + (n - d + 0.5) / (d + 0.5));
      score += (idf * f * (BM25_K1 + 1)) / (f + BM25_K1 * (1 - BM25_B + (BM25_B * lengths[i]) / avg));
    }
    return score;
  });
  return own.map((s, i) => s + NEIGHBOR_WEIGHT * ((own[i - 1] ?? 0) + (own[i + 1] ?? 0)));
}

/**
 * 予算に収まるように箇所を選ぶ。全文が収まるなら、そのまま返す。
 * query が空なら、冒頭と、資料全体から等間隔に選んだ箇所になる。
 */
export function selectPassages(text: string, query: string, budgetChars: number): SelectedPassages {
  if (text.length <= budgetChars) return { text, usedChars: text.length };
  const pieces = splitPieces(text);
  if (budgetChars < MIN_SELECT_BUDGET_CHARS) {
    let end = Math.max(0, budgetChars);
    if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end -= 1;
    return { text: text.slice(0, end), usedChars: end };
  }

  const picked = new Set<number>();
  // 末尾の印のぶんを先に取っておく
  let used = GAP_CHARS;
  const tryAdd = (i: number, limit: number): boolean => {
    if (picked.has(i)) return true;
    const cost = pieces[i].end - pieces[i].start + GAP_CHARS + pieces[i].section.length;
    if (used + cost > limit) return false;
    picked.add(i);
    used += cost;
    return true;
  };

  // 1. 冒頭
  const headLimit = Math.max(PIECE_CHARS + GAP_CHARS, budgetChars * HEAD_SHARE);
  for (let i = 0; i < pieces.length && tryAdd(i, headLimit); i++);

  // 2. 質問に関係する箇所
  const scores = scorePieces(text, pieces, query);
  const ranked = scores
    .map((score, i) => ({ score, i }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const hitLimit = budgetChars * (1 - SPREAD_SHARE);
  for (const r of ranked) if (!tryAdd(r.i, hitLimit)) break;

  // 3. 余りは全体から等間隔に。半分ずつ細かくしながら、まだ選んでいない所を埋める
  for (let parts = 2; parts <= pieces.length * 2; parts *= 2) {
    for (let k = 1; k < parts; k += 2) {
      tryAdd(Math.min(pieces.length - 1, Math.floor((pieces.length * k) / parts)), budgetChars);
    }
  }

  const order = [...picked].sort((a, b) => a - b);
  const out: string[] = [];
  let usedChars = 0;
  let prev = -1;
  for (const i of order) {
    const p = pieces[i];
    if (i !== prev + 1) {
      out.push(`\n…（中略・全体の ${Math.round((p.start / text.length) * 100)}% あたり）…\n${p.section ? `${p.section}\n` : ""}`);
    }
    out.push(text.slice(p.start, p.end));
    usedChars += p.end - p.start;
    prev = i;
  }
  // 資料がここで終わるように見せない
  if (prev < pieces.length - 1) out.push("\n…（以下省略）");
  return { text: out.join(""), usedChars };
}

/** 手がかりに足す、これまでの自分の質問の数と、1 つぶんの長さ */
const PREVIOUS_QUESTIONS = 2;
const PREVIOUS_CHARS = 200;

/**
 * 箇所を選ぶときの手がかり。「それはなぜ？」のような続きの質問は、それだけでは
 * 何の話か分からないので、これまでの自分の質問も足す。引用について聞いているときは引用も足す。
 */
export function passageQueryOf(
  question: string,
  messages: readonly { role: string; content: string; attachments?: readonly unknown[] }[] = [],
  quoted = "",
): string {
  const previous = messages
    .filter((m) => m.role === "user")
    .map((m) => (m.attachments?.length ? stripAttachmentSuffix(m.content) : m.content).trim())
    .filter((c) => c && c !== question.trim())
    .slice(-PREVIOUS_QUESTIONS)
    .map((c) => c.slice(0, PREVIOUS_CHARS));
  // いまの質問は両端を残して縮め、全体が 1,000 字（clampLexicalQuery の上限）に収まるようにする
  const q = question.trim();
  const current = q.length > 400 ? `${q.slice(0, 200)}\n${q.slice(-200)}` : q;
  return [current, quoted.trim().slice(0, 190), ...previous].filter(Boolean).join("\n");
}
