// 声で書く（段 2）: 発話 1 つを AI に渡して返ってくるものの型。サーバーとクライアントで共有する。
//
// AI に任せる範囲の線（2026-12-02 に決めた）:
// - AI は「書く手伝い」だけをする。今回声で書いた段落（recent）だけを整え・組み直してよい
// - 既にある記録は変えない。頼まれたら "existing" を返す。AI への質問・相談は "ask" を返す。
//   どちらも、画面側が話した文をそのままノートのチャットへ渡す（2026-12-03。変更は編集カードの提案になり、
//   「入れて」と言うかカードを押すまでノートには入らない）。チャットへ渡す先が無ければ、文のまま残す
// - ステップの中と外の移動は声の合図（commands.ts）だけ。AI に置き場所は決めさせない

/** 今回の「声で書く」で書いた段落 1 つ（AI が組み直してよいのはこれだけ） */
export type VoiceTurnRecent = { id: string; text: string };

/** 組み直しの種類 */
export type VoiceTurnEditAction = "bullets" | "numbered" | "table" | "heading";

export type VoiceTurnResult =
  /** 書き取り。text は聞き違いを直した文（数値と単位は聞こえたまま） */
  | { type: "text"; text: string }
  /**
   * 今回書いた段落への組み直しの頼みごと。targets は recent の id だけ（順序は文書の順）。
   * heading: heading に見出しの文。targets が空ならカーソルの場所に足す。あれば最初の target の前に足す
   * table: rows に表の中身（1 行目が見出し行）。targets を置き換える
   * bullets / numbered: targets を箇条書き・番号付きの項目にする（中身は変えない）
   */
  | { type: "edit"; action: VoiceTurnEditAction; targets: string[]; heading?: string; rows?: string[][] }
  /** 既にある記録（recent にないもの）を変える頼みごと。変えずに案内だけ出す */
  | { type: "existing" }
  /** AI への質問・相談（記録として書く文ではない）。話した文をそのままチャットへ渡す */
  | { type: "ask" }
  /**
   * 声で書く道具そのものへの合図（決まった言い方に当たらなかった発話を AI が見分けたもの）。
   * goto の step は 1 から（ステップの題の一覧の番号）。text は、移った先に書く文（「ステップ 2 に温度が 300 度と入力」の
   * 「温度が 300 度」）。発話にそのまま含まれる言葉だけ（isQuotedFrom で確かめる）
   */
  | { type: "cue"; cue: VoiceTurnSimpleCue }
  | { type: "cue"; cue: "goto"; step: number; text?: string };

/** 追加の値を持たない合図 */
export type VoiceTurnSimpleCue = "next" | "undo" | "undoAll" | "end" | "bottom";
export const VOICE_TURN_SIMPLE_CUES: readonly VoiceTurnSimpleCue[] = ["next", "undo", "undoAll", "end", "bottom"];

/** 一度に渡す recent の上限（新しい順に残す） */
export const MAX_VOICE_TURN_RECENT = 12;
/** 発話・各段落の字数の上限 */
export const MAX_VOICE_TURN_TEXT_CHARS = 1_000;
/** 表の大きさの上限（AI の出力をそのまま入れないための柵） */
export const MAX_VOICE_TURN_TABLE_ROWS = 30;
export const MAX_VOICE_TURN_TABLE_COLS = 8;

/** NFKC にして、数字の並び（1,000 のような桁区切りは区切りを除いて 1 つの数）を取り出す。漢数字は見ない */
function extractNumbers(s: string): string[] {
  return (s.normalize("NFKC").match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));
}

/**
 * 2 つの文の数字が、多重集合として同じか。AI が数値を黙って変えた文を採らないための機械の確かめ。
 * 「2次発酵」→「二次発酵」のように数字が消える変更も false（保守的）
 */
export function sameNumbers(a: string, b: string): boolean {
  const x = extractNumbers(a).sort();
  const y = extractNumbers(b).sort();
  return x.length === y.length && x.every((n, i) => n === y[i]);
}

/** 比べるための形: NFKC・空白なし */
const squash = (s: string): string => s.normalize("NFKC").replace(/\s+/g, "");

/**
 * 表の中身が、今回書いた段落の文から作られたものだけか。
 * 見出し行（1 行目）は新しい語でよい。それより下の空でないセルは、元の文に含まれていること
 */
export function isTableGrounded(rows: string[][], sourceTexts: string[]): boolean {
  if (!Array.isArray(rows) || rows.length < 2) return false;
  const source = squash(sourceTexts.join(""));
  const sourceNumbers = new Set(extractNumbers(sourceTexts.join("")));
  let cells = 0;
  for (const row of rows.slice(1)) {
    for (const cell of Array.isArray(row) ? row : []) {
      if (typeof cell !== "string") return false;
      const c = squash(cell);
      if (!c) continue;
      cells += 1;
      if (!source.includes(c)) return false;
      if (extractNumbers(cell).some((n) => !sourceNumbers.has(n))) return false;
    }
  }
  return cells > 0;
}

/** 見出しの文: 改行・制御文字を空白にしてから整える（1 行の見出しにする） */
export function cleanHeadingText(s: string): string {
  return s.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** 移った先に書く文が、発話にそのまま含まれる言葉か（AI が言っていない中身を書かせない）。空白と全角半角の違いは見ない */
export function isQuotedFrom(text: string, utterance: string): boolean {
  const t = squash(text);
  return t.length > 0 && squash(utterance).includes(t);
}
