// 見出しのブロックの level を、保存された JSON から 1〜6 の整数で読む。
//
// 読み込みの関所（blocks/registry.ts）を通らない読み手 — 検索の索引づくり・AI に渡す本文づくり・MCP —
// は、level をそのまま "#" を並べる回数に使っていた。負の数では repeat が投げ、大きな数では
// 何億文字もの文字列ができる（1 つの値で、裏の索引づくりが終わらなくなる）。

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * 見出しの level。1〜6 の整数（数字の文字列も可）はそのまま、6 より大きい数は 6、
 * それ以外（無い・0 以下・整数でない・数でない）は fallback
 */
export function headingLevelOf(block: unknown, fallback: HeadingLevel): HeadingLevel {
  const raw = (block as { props?: { level?: unknown } } | null | undefined)?.props?.level;
  const level = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (level > 6) return 6;
  return Number.isInteger(level) && level >= 1 ? (level as HeadingLevel) : fallback;
}
