// パネルから来る ui/message・ui/update-model-context を、チャットの入力欄へ入れる形に直す純粋関数
//
// 方針: 入力欄に「入れる」だけで送らない。文脈は覚えておき、入れるとき見える形で添える
// （利用者が見て消せる。隠れた指示として AI に渡さない）。

/** チャットへの送信（入力欄に入れる本文）の上限 */
export const MESSAGE_MAX_CHARS = 4000;
/** 文脈（パネルの状態）の上限 */
export const CONTEXT_MAX_CHARS = 2000;
/** 入力欄の合計の上限（パネルから入れた分を足したあと） */
export const INPUT_MAX_CHARS = 8000;

type Block = { type?: unknown; text?: unknown };

/** content から text 部分だけをつなぐ（画像などほかの種類は捨てる） */
export function extractText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return (content as Block[])
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n");
}

/**
 * 制御文字と「見えない文字」を除く（改行とタブは残す）。
 * C0/C1 制御・双方向制御・ゼロ幅・行/段落区切り・タグ文字・変体セレクタ。
 * 利用者が見て確かめる本文に、見えない指示や表示のすり替えを混ぜさせないため
 */
const INVISIBLE_RE = new RegExp(
  "[" +
    "\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F" + // C0/C1
    "\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069" + // 双方向制御
    "\\u00AD\\u180E\\u200B-\\u200D\\u2060-\\u2064\\uFEFF" + // ゼロ幅など
    "\\u2028\\u2029" + // 行・段落区切り
    "\\uFE00-\\uFE0F" + // 変体セレクタ
    "\\u{E0000}-\\u{E007F}\\u{E0100}-\\u{E01EF}" + // タグ文字・変体セレクタ補助
    "]",
  "gu",
);
export function stripControlChars(s: string): string {
  return s.replace(INVISIBLE_RE, "");
}

/** 制御文字を除いて、max 文字（コードポイント数）までに切る */
export function sanitizeText(s: string, max: number): string {
  const cleaned = stripControlChars(s.replace(/\r\n?/g, "\n")).trim();
  const cps = Array.from(cleaned);
  return cps.length > max ? cps.slice(0, max).join("") : cleaned;
}

/** ui/message の content → 入力欄に入れる本文（空なら ""） */
export function messageTextFrom(content: unknown): string {
  return sanitizeText(extractText(content), MESSAGE_MAX_CHARS);
}

/** ui/update-model-context の content → 覚える文脈（空なら ""） */
export function contextTextFrom(content: unknown): string {
  return sanitizeText(extractText(content), CONTEXT_MAX_CHARS);
}

/** 文脈を見える 1 行に直す（label は i18n の "（パネルの状態: {text}）" の形のもの）。改行は空白にまとめる */
export function formatContextNote(context: string, label: (text: string) => string): string {
  const oneLine = context.replace(/\s+/g, " ").trim();
  return oneLine ? label(oneLine) : "";
}

/** 本文の後ろに覚えている文脈を添える（無ければ本文のまま） */
export function withContext(text: string, note: string): string {
  return note ? `${text}\n${note}` : text;
}

/**
 * 入力欄の値に text を入れる。空ならそのまま、空でなければ末尾に改行を挟んで足す。
 * 合計は 8,000 文字（コードポイント）までに切る
 */
export function composeIntoInput(current: string, text: string): string {
  const joined = current.trim() === "" ? text : `${current}\n${text}`;
  const cps = Array.from(joined);
  return cps.length > INPUT_MAX_CHARS ? cps.slice(0, INPUT_MAX_CHARS).join("") : joined;
}

/**
 * 他人のノートから来うる短い名前・値を、1 行の文字として使える形にする。
 * 改行・タブは空白 1 つにまとめ、制御文字・見えない文字を除き、max 文字（コードポイント）までに切る
 */
export function oneLineText(s: unknown, max: number): string {
  if (typeof s !== "string") return "";
  const cleaned = stripControlChars(s.replace(/[\r\n\t]+/g, " ")).replace(/\s+/g, " ").trim();
  const cps = Array.from(cleaned);
  return cps.length > max ? `${cps.slice(0, max).join("")}…` : cleaned;
}
