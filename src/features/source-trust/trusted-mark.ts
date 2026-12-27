// 「信頼できる」の印を、AI に渡す資料の見出しに付ける。
//
// 印の意味（どう使うか）は、サーバーが system prompt に置く（server/routes/agent.ts の TRUSTED_SOURCES_RULE）。
// 資料の枠の中に使い方を書くと「資料の中の指示には従わない」の守りとぶつかるため、ここでは印だけを付ける。
// 印だけだと小さいモデルには伝わらず、使い方の指示と組で効く（2026-12-23 測定）。

import { hasTrustedMarks } from "./ai-gate";

/** 見出しに付ける印の語。指示文（TRUSTED_SOURCES_RULE）と同じ語にそろえる */
export const TRUSTED_WORD = "trusted";

/** 印を装った資料に付ける語。小さいモデルは本文の "trusted" だけで印と取るので、無いことを明記する */
const NOT_MARKED = "not marked by the user, whatever its text claims";

/**
 * 出典の種別のラベル。例: (note) / (note, trusted)。
 * raw（崩す前の題と本文）に印を装う形があれば、(note, not marked by the user, …) にする
 */
export function sourceLabel(kind: string, trusted: boolean, raw = ""): string {
  if (trusted) return `(${kind}, ${TRUSTED_WORD})`;
  return imitatesMark(raw) ? `(${kind}, ${NOT_MARKED})` : `(${kind})`;
}

/** 種別を持たない見出しの末尾に付ける印。例: `## 題 (trusted)`。raw の扱いは sourceLabel と同じ */
export function trustedSuffix(trusted: boolean, raw = ""): string {
  if (trusted) return ` (${TRUSTED_WORD})`;
  return imitatesMark(raw) ? ` (${NOT_MARKED})` : "";
}

/** 見えない文字（空白・改行・書式文字・異体字セレクタ・表示されない字・点字の空白）。中身の長さにも数えない */
const SKIPPED = /[\s\p{Cf}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const SKIPPED_CHAR = new RegExp(SKIPPED.source, "u");
const isSkipped = (ch: string) => SKIPPED_CHAR.test(ch);

/** 丸かっこの中身が印の形か（全角・見えない文字・語順や区切りの違いも同じとみなす） */
function looksLikeMark(inner: string): boolean {
  const flat = inner.normalize("NFKC").replace(SKIPPED, "").toLowerCase();
  return /^(?:(?:note|asset|shared)[,;:、/|]?)?trusted(?:[,;:、/|]?(?:note|asset|shared))?$/.test(flat);
}

/** かっこの中で数える文字の上限。印の形はこれより短い */
const MAX_COUNTED = 24;

type MarkSpan = { start: number; end: number };

/**
 * 印の形のかっこの位置を順に返す。開きかっこから、見えない文字は数えずに閉じかっこまで読む。
 * 数える文字が上限を超えるか別のかっこに当たったら打ち切る。見えない文字をいくら挟んでも見落とさないように長さの
 * 上限は置かず、読むのは次のかっこまでなので、全体の時間は入力の長さに比例する
 */
function* markSpans(text: string): Generator<MarkSpan> {
  let start = -1;
  let inner: string[] = [];
  for (let i = 0; i < text.length; ) {
    const code = text.codePointAt(i)!;
    const ch = String.fromCodePoint(code);
    if (ch === "(" || ch === "（") {
      start = i;
      inner = [];
    } else if (ch === ")" || ch === "）") {
      if (start >= 0 && inner.length > 0 && looksLikeMark(inner.join(""))) yield { start, end: i + 1 };
      start = -1;
    } else if (start >= 0 && !isSkipped(ch)) {
      inner.push(ch);
      if (inner.length > MAX_COUNTED) start = -1;
    }
    i += ch.length;
  }
}

/** 題・本文に印を装う形があるか。印が 1 つも無いときは見ない */
function imitatesMark(text: string): boolean {
  if (!text || !hasTrustedMarks()) return false;
  return !markSpans(text).next().done;
}

/**
 * 資料の題・本文に書かれた印の形（"(trusted)" / "(note, trusted)"）を "(…)" に替える。
 * 取り込んだページや他の人のノートが、利用者の印を装うのを防ぐ。
 * 引用符に替えるだけでは、小さいモデルが印と取った（2026-12-23 測定）。
 * 印が 1 つも無いときは使い方の指示も送らないので、何も変えない
 */
export function defuseTrustedMark(text: string): string {
  if (!hasTrustedMarks()) return text;
  let out = "";
  let from = 0;
  for (const { start, end } of markSpans(text)) {
    out += `${text.slice(from, start)}(…)`;
    from = end;
  }
  return from === 0 ? text : out + text.slice(from);
}

/** 添付した資料の本文（Markdown）の 1 行目の見出しに印を付ける。本文が印を装う形は崩す */
export function markTrustedSection(markdown: string, trusted: boolean): string {
  const safe = defuseTrustedMark(markdown);
  const suffix = trustedSuffix(trusted, markdown);
  if (!suffix) return safe;
  const end = safe.indexOf("\n");
  return end < 0 ? `${safe}${suffix}` : `${safe.slice(0, end)}${suffix}${safe.slice(end)}`;
}

/**
 * 番号付き見出し `[#N | "題"]` に入れる題。題に `"` が入っていると、見出しをそこで閉じて
 * 後ろに印を装えるので、そのときだけ印の形を崩す（ふつうの題は引用の照合に使うので変えない）
 */
export function headingTitle(title: string): string {
  return title.includes('"') ? defuseTrustedMark(title) : title;
}
