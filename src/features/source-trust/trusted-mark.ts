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

/** 丸かっこの中身が印の形か（全角・見えない文字・語順や区切りの違いも同じとみなす） */
function looksLikeMark(inner: string): boolean {
  const flat = inner.normalize("NFKC").replace(/[\s\u200b-\u200d\u2060\ufeff]/g, "").toLowerCase();
  return /^(?:(?:note|asset|shared)[,;:、/|]?)?trusted(?:[,;:、/|]?(?:note|asset|shared))?$/.test(flat);
}

const BRACKETED = /[(（]([^()（）\n]{1,40})[)）]/g;

/** 題・本文に印を装う形があるか。印が 1 つも無いときは見ない */
function imitatesMark(text: string): boolean {
  if (!text || !hasTrustedMarks()) return false;
  return [...text.matchAll(BRACKETED)].some((m) => looksLikeMark(m[1]));
}

/**
 * 資料の題・本文に書かれた印の形（"(trusted)" / "(note, trusted)"）を "(…)" に替える。
 * 取り込んだページや他の人のノートが、利用者の印を装うのを防ぐ。
 * 引用符に替えるだけでは、小さいモデルが印と取った（2026-12-23 測定）。
 * 印が 1 つも無いときは使い方の指示も送らないので、何も変えない
 */
export function defuseTrustedMark(text: string): string {
  if (!hasTrustedMarks()) return text;
  return text.replace(BRACKETED, (whole, inner: string) => (looksLikeMark(inner) ? "(…)" : whole));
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
