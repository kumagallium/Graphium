// 上付き・下付き（superscript / subscript）の共通定義と Markdown との相互変換
//
// ノート本文では BlockNote の boolean style（content[].styles.superscript / .subscript）
// として持つ。エディタ側の定義（style spec・ショートカット・ツールバーのボタン）は
// base/script-styles.ts。ここにはエディタに依存しない純ロジックだけを置く。
//
// Markdown には上付き・下付きの記法が無いので HTML の <sup> / <sub> で表す。
// GitHub・Obsidian・VitePress などの Markdown 表示でもそのまま上付き・下付きになり、
// AI もそのまま読める。書式を捨てて素のテキストにすると「10⁵」が「105」、
// 「x₁₀」が「x10」になり、AI への引用やエクスポートで意味が変わってしまう。

import { maskCodeRegions, unmaskCodeRegions } from "./markdown-code-regions";
import { linearRegExp, pairedStarts } from "./linear-scan";
import { ownSet } from "./own-table";

export type ScriptStyle = "superscript" | "subscript";

/** 上付き → 下付きの順（ツールバーに並べる順でもある） */
export const SCRIPT_STYLES: readonly ScriptStyle[] = ["superscript", "subscript"];

const TAGS: Record<ScriptStyle, "sup" | "sub"> = { superscript: "sup", subscript: "sub" };

/** 表示・書き出しに使う HTML タグ名 */
export function scriptStyleTag(style: ScriptStyle): "sup" | "sub" {
  return TAGS[style];
}

/** 上付きと下付きは同時に付けない。片方を付けるときに外す側を返す */
export function oppositeScriptStyle(style: ScriptStyle): ScriptStyle {
  return style === "superscript" ? "subscript" : "superscript";
}

/** styles に付いている上付き・下付き（両方ある壊れたデータは上付きを優先） */
function activeScriptStyle(styles: Record<string, unknown> | undefined): ScriptStyle | null {
  if (styles?.superscript) return "superscript";
  if (styles?.subscript) return "subscript";
  return null;
}

function withoutScriptStyles(styles: Record<string, unknown> | undefined): Record<string, unknown> {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(styles ?? {})) {
    if (key !== "superscript" && key !== "subscript") ownSet(rest, key, value);
  }
  return rest;
}

// ─────────────────────────────────────────────
// 書き出し（ブロック → Markdown）
// ─────────────────────────────────────────────

// タグの中で Markdown 記法として働いてしまう文字。* や _ は同じ行の別の * と組になって
// 強調に化けうる（「p* と q*」の上付きアスタリスク同士が斜体の範囲を作ってしまう）。
const MARKDOWN_SPECIALS = /[\\`*_[\]~]/g;

function escapeForScriptTag(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(MARKDOWN_SPECIALS, (c) => `\\${c}`);
}

/**
 * escapeForScriptTag の逆。Markdown パーサを通さずにタグの中身を読み戻す所
 * （Wiki の parseInlineCitations）で使う。AI が書き返した「<sup>\*</sup>」を「*」に戻す。
 */
export function unescapeScriptTagText(text: string): string {
  return text
    .replace(/\\([\\`*_[\]~])/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * テキスト 1 片を Markdown 用に <sup> / <sub> で包む。
 * 戻り値の styles からは上付き・下付きを除く（残りの書式だけを呼び出し側が扱う）。
 * コード書式（styles.code）の片は包まない — コードの中ではタグが文字のまま出るため。
 */
export function scriptStyleToMarkdown(
  text: string,
  styles: Record<string, unknown> | undefined,
): { text: string; styles: Record<string, unknown> } {
  const style = activeScriptStyle(styles);
  if (!style) return { text, styles: styles ?? {} };
  const rest = withoutScriptStyles(styles);
  if (!text || styles?.code) return { text, styles: rest };
  const tag = TAGS[style];
  return { text: `<${tag}>${escapeForScriptTag(text)}</${tag}>`, styles: rest };
}

// ─────────────────────────────────────────────
// 取り込み（Markdown → ブロック）
// ─────────────────────────────────────────────

// パース前にタグを置き換える目印。Markdown として無害な文字列にする
// （数式の {{GWMATH_n}}・wikilink の {{GWLINK_n}} と同じ流儀）
const MARKERS: Record<ScriptStyle, { open: string; close: string }> = {
  superscript: { open: "{{GWSUP_OPEN}}", close: "{{GWSUP_CLOSE}}" },
  subscript: { open: "{{GWSUB_OPEN}}", close: "{{GWSUB_CLOSE}}" },
};
const MARKER_REGEX = /\{\{GW(SUP|SUB)_(OPEN|CLOSE)\}\}/g;
const MARKER_HEAD = "{{GWSU";

// 1 行の中で閉じている <sup>…</sup> / <sub>…</sub>。中身に改行・表の区切り（|）・
// 入れ子の sup / sub タグを含むものは対象外にして、従来どおり BlockNote に任せる
// （目印の片方だけが別の段落やセルに分かれないようにするため）。
const SCRIPT_TAG_PAIR = /<(sup|sub)(?:\s[^<>]*)?>((?:(?!<\/?(?:sup|sub)\b)[^\n|])+?)<\/\1\s*>/gi;

/**
 * Markdown 中の <sup>…</sup> / <sub>…</sub> を目印に置き換える（パース前）。
 *
 * BlockNote の Markdown パーサは生の HTML タグを捨てて中身だけを残す。そこでタグの
 * 位置だけを目印として残し、中身は通常どおり Markdown として解釈させる。脚注リンク
 * （<sup>[1](#fn1)</sup>）や \* のエスケープはそのまま効く。&amp; などの文字参照は
 * BlockNote 0.51 からのパーサが戻さないので、restoreScriptTags 側で戻す。
 * コード領域の中は置き換えない（HTML のサンプルコードを壊さないため）。
 */
export function markScriptTags(markdown: string): string {
  if (!/<su[pb]\b/i.test(markdown)) return markdown;
  const { text, codes } = maskCodeRegions(markdown);
  const marked = text.replace(SCRIPT_TAG_PAIR, (_full, tag: string, inner: string) => {
    const marker = MARKERS[tag.toLowerCase() === "sup" ? "superscript" : "subscript"];
    return `${marker.open}${inner}${marker.close}`;
  });
  return unmaskCodeRegions(marked, codes);
}

// タグの中の「\ の直後の [ ] ( )」の間に挟む目印。Unicode の非文字（内部処理用に予約されていて、
// ふつうの文章には現れない）にする
const DELIMITER_GUARD = "\uFDEF";

// 1 行の中で閉じている <sup>…</sup> / <sub>…</sub>（入れ子の sup / sub は含まない）。
// markScriptTags と違って表の区切り | を含むものも対象にする — Wiki の読み戻し
// （parseInlineCitations）は | を含むタグも上付き・下付きとして読むため
const SCRIPT_TAG_IN_LINE = /(<(sup|sub)(?:\s[^<>]*)?>)((?:(?!<\/?(?:sup|sub)\b)[^\n])+?)(<\/\2\s*>)/gi;

/**
 * <sup>…</sup> / <sub>…</sub> の中の \[ \] \( \) を、数式の区切りとして拾われない形にする。
 * 数式を拾う前（features/math/markdown-math.ts の stashMath）に通し、拾い終わったら restore で戻す。
 *
 * タグの中の \ は書き出し側（escapeForScriptTag）のエスケープで、数式の区切りではない。
 * 上付きの「[1]」は「<sup>\[1\]</sup>」、上付きの「\(」は「<sup>\\(</sup>」と書かれるので、
 * そのまま拾うと「1」の数式ブロックができ、タグの対も割れて上付きが消える。
 * \ と区切りの間に目印を 1 文字挟んで拾われないようにする（\ は動かさないので、$ の直前の \ など
 * 数式の判定のほかの規則は変わらない）。タグの中の $…$ は従来どおり数式として拾われる。
 */
export function guardScriptTagEscapes(markdown: string): { text: string; restore: (text: string) => string } {
  const unchanged = { text: markdown, restore: (text: string) => text };
  // 目印の文字がもともと本文にあると restore で一緒に消してしまうので、そのときは何もしない
  // （タグの中も従来どおりの読み方に戻る。非文字なので、ふつうの本文やコピーした文章には現れない）
  if (!/<su[pb]\b/i.test(markdown) || markdown.includes(DELIMITER_GUARD)) return unchanged;
  const text = markdown.replace(
    SCRIPT_TAG_IN_LINE,
    (_full, open: string, _tag: string, inner: string, close: string) =>
      `${open}${inner.replace(/\\(?=[[\]()])/g, `\\${DELIMITER_GUARD}`)}${close}`,
  );
  if (text === markdown) return unchanged;
  return { text, restore: (s: string) => s.split(DELIMITER_GUARD).join("") };
}

/**
 * パース済みブロック配列から目印を取り除き、目印に挟まれたテキストに上付き・下付きを付ける。
 * 目印は markScriptTags が同じ行の中で対にしたものなので、段落・見出し・セルの
 * inline 配列 1 つの中で閉じる。リンクの中身にまたがることはあるので、
 * 「いま上付きの中か」は配列の中で持ち越す。
 */
export function restoreScriptTags(blocks: unknown): any[] {
  if (!Array.isArray(blocks)) return [];
  return blocks.map(restoreBlock);
}

function restoreBlock(block: any): any {
  if (!block || typeof block !== "object") return block;
  let next = block;
  if (Array.isArray(block.children) && block.children.length > 0) {
    const children = block.children.map(restoreBlock);
    if (children.some((c: any, i: number) => c !== block.children[i])) next = { ...next, children };
  }
  const content = restoreContent(block.content);
  if (content !== block.content) next = { ...next, content };
  return next;
}

function restoreContent(content: any): any {
  if (Array.isArray(content)) return restoreInlines(content);
  if (content && typeof content === "object" && Array.isArray(content.rows)) {
    // テーブルはセル（inline 配列 / { type: "tableCell", content }）ごとに戻す
    const rows = content.rows.map((row: any) => {
      if (!Array.isArray(row?.cells)) return row;
      const cells = row.cells.map((cell: any) => {
        if (Array.isArray(cell)) return restoreInlines(cell);
        if (cell && typeof cell === "object" && Array.isArray(cell.content)) {
          const inner = restoreInlines(cell.content);
          return inner === cell.content ? cell : { ...cell, content: inner };
        }
        return cell;
      });
      return cells.some((c: any, i: number) => c !== row.cells[i]) ? { ...row, cells } : row;
    });
    return rows.some((r: any, i: number) => r !== content.rows[i]) ? { ...content, rows } : content;
  }
  return content;
}

function containsMarker(inline: any): boolean {
  if (!inline || typeof inline !== "object") return false;
  if (typeof inline.text === "string" && inline.text.includes(MARKER_HEAD)) return true;
  return Array.isArray(inline.content) && inline.content.some(containsMarker);
}

function restoreInlines(inlines: any[]): any[] {
  if (!inlines.some(containsMarker)) return inlines;
  return applyMarkers(inlines, { active: null });
}

function applyMarkers(inlines: any[], state: { active: ScriptStyle | null }): any[] {
  const out: any[] = [];
  for (const inline of inlines) {
    if (inline?.type === "link" && Array.isArray(inline.content)) {
      out.push({ ...inline, content: applyMarkers(inline.content, state) });
      continue;
    }
    if (!inline || inline.type !== "text" || typeof inline.text !== "string") {
      out.push(inline);
      continue;
    }
    const text: string = inline.text;
    let last = 0;
    MARKER_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MARKER_REGEX.exec(text)) !== null) {
      pushPiece(out, inline, text.slice(last, m.index), state.active);
      const style: ScriptStyle = m[1] === "SUP" ? "superscript" : "subscript";
      if (m[2] === "OPEN") state.active = style;
      else if (state.active === style) state.active = null;
      last = m.index + m[0].length;
    }
    pushPiece(out, inline, text.slice(last), state.active);
  }
  return out;
}

function pushPiece(out: any[], inline: any, text: string, active: ScriptStyle | null): void {
  if (!text) return;
  if (!active) {
    out.push(text === inline.text ? inline : { ...inline, text });
    return;
  }
  // タグの中の &lt; &gt; &amp; は書き出し側（escapeForScriptTag）が付けたもの。
  // BlockNote 0.51 からの Markdown パーサは文字参照を戻さない（\* などの \ エスケープは戻す）ので、
  // ここで戻す。\ エスケープはパーサが済ませているので、unescapeScriptTagText は使わない
  out.push({
    ...inline,
    text: decodeScriptTagEntities(text),
    styles: { ...withoutScriptStyles(inline.styles), [active]: true },
  });
}

/** escapeForScriptTag が付けた文字参照だけを戻す（\ エスケープは Markdown パーサが戻している） */
function decodeScriptTagEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// ─────────────────────────────────────────────
// 表示（<sup> / <sub> 入りの文字列 → 片の並び）
// ─────────────────────────────────────────────

export type ScriptTextPiece = { text: string; style: ScriptStyle | null };

// 閉じの無いタグが並んでも読み直さないように、開始位置を絞る
const SCRIPT_TAG_RE = linearRegExp(
  /<(sup|sub)>([\s\S]*?)<\/\1>/g,
  pairedStarts([["<sup>", "</sup>"], ["<sub>", "</sub>"]]),
);

/**
 * <sup> / <sub> を含む文字列を、上付き・下付きの片とそれ以外の片に分ける。
 * AI に渡した本文から引いた文（出典照合の引用など）を、タグの文字のまま見せずに表示するため。
 * 閉じていないタグや入れ子は文字のまま残す（壊れた入力でも文字は失わない）。
 */
export function splitScriptTags(text: string): ScriptTextPiece[] {
  const pieces: ScriptTextPiece[] = [];
  const re = SCRIPT_TAG_RE;
  re.lastIndex = 0;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) pieces.push({ text: text.slice(last, m.index), style: null });
    pieces.push({ text: unescapeScriptTagText(m[2]), style: m[1] === "sup" ? "superscript" : "subscript" });
    last = re.lastIndex;
  }
  if (last < text.length) pieces.push({ text: text.slice(last), style: null });
  return pieces;
}
