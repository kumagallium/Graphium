// 計算ブロックの「定義の棚」（純ロジック）
//
// よく使う定数・式・関数を棚に置き、ほかのノートの計算ブロックへ写して使う。
//
// 決まり:
// - 棚の 1 件は、式の欄の 1 行（`R = 8.314 J/(mol K)  # 気体定数`・`f(x) = 式`）か、
//   計算ブロックまるごと（定数と、それを使う式がそろって意味を持つ計算）。保存する式の書き方は増やさない
// - 写すだけで、つながりは持たない。棚を直しても、写した先のノートの式も結果も変わらない
//   （実験の記録として、過去の計算があとから変わらないことを優先する）
// - 棚の中で名前は 1 つ。同じ名前を置くと置き換える。1 行の名前は式が作る名前、まるごとの名前は計算ブロックの名前
// - 表を読む式（`col(...)` など）も置ける。写した先のノートに同じ名前の表が無ければ、そこでエラーが出る
// - 保存は shelf-store.ts（appData の `calc-definitions`）

import { definedBy, trailingComment } from "./chain";
import { CALC_COMPLETABLE } from "./functions";

/** 棚の 1 件 */
export type CalcDefinition = {
  /** line: 式の欄の 1 行。block: 計算ブロックまるごと */
  kind: "line" | "block";
  /** 棚の中で 1 つ。line は式が作る名前（`R`・`kappa`）、block は計算ブロックの名前 */
  name: string;
  /** 式の文字。line は 1 行（前後の空白は落としてある）、block は 2 行以上 */
  source: string;
  /** 置いた日時（ISO 8601） */
  addedAt: string;
};

/** 棚に置く前の 1 件（日時なし） */
export type CalcDefinitionDraft = Pick<CalcDefinition, "kind" | "name" | "source">;

/** 1 行の式の長さの上限（文字数） */
export const CALC_DEFINITION_LINE_MAX = 400;
/** まるごとの上限（行数・文字数・名前の長さ） */
export const CALC_DEFINITION_BLOCK_LINES_MAX = 80;
export const CALC_DEFINITION_BLOCK_MAX = 6000;
export const CALC_DEFINITION_NAME_MAX = 80;

const NAME_ONLY = /^[A-Za-z_\u00C0-\u02AF\u0370-\u03FF][A-Za-z_\u00C0-\u02AF\u0370-\u03FF0-9]*$/;

/**
 * 式の欄の 1 行を、棚に置ける形にする。置けない行は null:
 * 名前を作らない行・要素への代入（`x[2] = …`）・長すぎる式
 */
export function definitionOfLine(line: string): CalcDefinitionDraft | null {
  if (typeof line !== "string" || line.includes("\n") || line.includes("\r")) return null;
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.length > CALC_DEFINITION_LINE_MAX || trimmed.startsWith("//")) return null;
  const defined = definedBy(trimmed);
  if (!defined || !NAME_ONLY.test(defined.name)) return null;
  // `x[2] = …` は名前を作るのでなく、ある列の 1 か所を書き換える
  if (new RegExp(`^${defined.name}\\s*\\[`).test(trimmed)) return null;
  return { kind: "line", name: defined.name, source: trimmed };
}

/**
 * 計算ブロックまるごとを、棚に置ける形にする。置けないものは null:
 * 名前が無い・式が 2 行に満たない（1 行なら行として置く）・長すぎる
 */
export function definitionOfBlock(name: string, source: string): CalcDefinitionDraft | null {
  if (typeof name !== "string" || typeof source !== "string") return null;
  const trimmedName = name.normalize("NFC").trim();
  if (trimmedName === "" || trimmedName.length > CALC_DEFINITION_NAME_MAX || /[\n\r]/.test(trimmedName)) return null;
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd());
  // 先頭の空行は位置だけ進めてまとめて落とす（1 行ずつ詰めると、空行だけの巨大な中身で固まる）
  const start = lines.findIndex((l) => l.trim() !== "");
  if (start < 0) return null;
  lines.splice(0, start);
  while (lines[lines.length - 1].trim() === "") lines.pop();
  const text = lines.join("\n");
  if (lines.filter((l) => l.trim() !== "").length < 2) return null;
  if (lines.length > CALC_DEFINITION_BLOCK_LINES_MAX || text.length > CALC_DEFINITION_BLOCK_MAX) return null;
  return { kind: "block", name: trimmedName, source: text };
}

/** 棚に置ける形に整える（種類ごとの決まりを確かめる）。置けないものは null */
export function normalizeDefinition(def: { kind?: unknown; name?: unknown; source?: unknown }): CalcDefinitionDraft | null {
  if (typeof def.name !== "string" || typeof def.source !== "string") return null;
  if (def.kind === "block") {
    const block = definitionOfBlock(def.name, def.source);
    return block && block.name === def.name ? block : null;
  }
  if (def.kind !== "line") return null;
  const line = definitionOfLine(def.source);
  return line && line.name === def.name ? line : null;
}

/** 保存してあった 1 件を読む。形が違う・式と名前が合わないものは null */
export function parseCalcDefinition(raw: unknown): CalcDefinition | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const def = normalizeDefinition(raw as Record<string, unknown>);
  if (!def) return null;
  const { addedAt } = raw as Record<string, unknown>;
  return { ...def, addedAt: typeof addedAt === "string" ? addedAt.slice(0, 40) : "" };
}

/** 説明。1 行なら行の右の注釈、まるごとなら先頭の注釈の行（`# 生地の配合`）。無ければ空 */
export function definitionLabel(def: Pick<CalcDefinition, "kind" | "source">): string {
  if (def.kind === "line") return trailingComment(def.source) ?? "";
  const first = def.source.split("\n")[0].trim();
  return first.startsWith("#") ? first.replace(/^#+\s*/, "") : "";
}

/** まるごとの、式の行の数（空の行と注釈だけの行は数えない） */
export function formulaCount(def: Pick<CalcDefinition, "source">): number {
  return def.source.split("\n").filter((l) => l.trim() !== "" && !/^\s*(#|\/\/)/.test(l)).length;
}

/** 関数の定義（`f(x) = …`）か */
export function isFunctionDefinition(def: Pick<CalcDefinition, "kind" | "source">): boolean {
  return def.kind === "line" && definedBy(def.source)?.isFunction === true;
}

/** 行ごとに、空白の数の違いは同じ式とみなす */
function sameSource(a: string, b: string): boolean {
  const norm = (s: string) => s.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n");
  return norm(a) === norm(b);
}

/** 式と棚の関係: 置ける（new）・同じものが置いてある（same）・同じ名前で中身が違う（differs） */
export type ShelfState = "new" | "same" | "differs";

export function shelfStateOf(def: CalcDefinitionDraft, shelf: readonly CalcDefinition[]): ShelfState {
  const on = shelf.find((d) => d.name === def.name);
  return !on ? "new" : on.kind === def.kind && sameSource(on.source, def.source) ? "same" : "differs";
}

/** 「この計算から置く」に並べる行の数の上限 */
export const PLACEABLE_MAX = 40;

/** 棚に置けるものと、棚との関係 */
export type Placeable = CalcDefinitionDraft & { state: ShelfState };

/** このブロックの行のうち、棚に置けるものと、棚との関係（同じ名前は最後の行だけ） */
export function placeableLines(source: string, shelf: readonly CalcDefinition[]): Placeable[] {
  const byName = new Map<string, CalcDefinitionDraft>();
  for (const line of source.split("\n")) {
    const def = definitionOfLine(line);
    if (!def) continue;
    byName.delete(def.name);
    byName.set(def.name, def);
  }
  // 一覧に並べるのは PLACEABLE_MAX 件まで（大きな計算で、一覧が数式の描画で固まらないように）
  return [...byName.values()].slice(0, PLACEABLE_MAX).map((def) => ({ ...def, state: shelfStateOf(def, shelf) }));
}

/**
 * このブロックをまるごと置くときの形と、棚との関係。
 * 式が 2 行に満たない・長すぎるなら null（行として置く）。名前が無いなら "unnamed"（名前を付ければ置ける）
 */
export function placeableBlock(name: string, source: string, shelf: readonly CalcDefinition[]): Placeable | "unnamed" | null {
  if (!definitionOfBlock(name.trim() || "x", source)) return null;
  const def = definitionOfBlock(name, source);
  return def ? { ...def, state: shelfStateOf(def, shelf) } : "unnamed";
}

/** 絞り込み（名前・式・説明のどこかに、空白で区切った語がすべて含まれるもの） */
export function filterDefinitions<D extends Pick<CalcDefinition, "name" | "source">>(shelf: readonly D[], query: string): D[] {
  const words = query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...shelf];
  return shelf.filter((d) => {
    const hay = `${d.name}\n${d.source}`.normalize("NFKC").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** 名前を探すときに読む 1 行の長さの上限。これより長い行は式として読まない */
const SCAN_LINE_MAX = 2000;

/** この式の欄（と、上から借りている行）が既に作っている名前 */
export function definedNames(source: string): Set<string> {
  const out = new Set<string>();
  for (const line of source.split("\n")) {
    // 極端に長い行は読まない（名前を読む正規表現が、長い空白の並びで遅くなる）
    if (line.length > SCAN_LINE_MAX) continue;
    const name = definedBy(line)?.name;
    if (name) out.add(name);
  }
  return out;
}

/**
 * 棚の式（1 行でも、まるごとでも）を式の欄へ写す。カーソルのある行が空ならそこへ、そうでなければその行の上へ入れる
 * （定義は使う行より上に要るため）。戻り値は新しい文字とカーソルの位置
 */
export function placeDefinition(text: string, caret: number, line: string): { text: string; caret: number } {
  const at = Math.max(0, Math.min(caret, text.length));
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const nextBreak = text.indexOf("\n", at);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  if (text.slice(lineStart, lineEnd).trim() === "") {
    const next = text.slice(0, lineStart) + line + text.slice(lineEnd);
    return { text: next, caret: lineStart + line.length };
  }
  const next = `${text.slice(0, lineStart)}${line}\n${text.slice(lineStart)}`;
  return { text: next, caret: at + line.length + 1 };
}

/** 名前の打ちかけに出す、棚の候補 */
export type DefinitionSuggestion = {
  /** 置き換えの始まり（text の中の位置）。ここからカーソルまでを名前で置き換える */
  replaceFrom: number;
  /** 前方一致した棚の名前 */
  names: string[];
};

const FUNCTION_NAMES = new Set(CALC_COMPLETABLE.map((f) => f.name));
const TAIL_NAME = /[A-Za-z_\u00C0-\u02AF\u0370-\u03FF][A-Za-z_\u00C0-\u02AF\u0370-\u03FF0-9]*$/;

/**
 * カーソルの直前が名前の打ちかけなら、前方一致する棚の名前を返す。出さない場所:
 * 文字列・注釈の中／数のすぐ後ろ（単位）／`to` の後ろ／この式の欄で既に作っている名前・関数の一覧と同じ名前
 */
export function computeDefinitionSuggestion(
  text: string,
  caret: number,
  shelf: readonly CalcDefinition[],
  taken: ReadonlySet<string>,
): DefinitionSuggestion | null {
  if (shelf.length === 0) return null;
  const before = text.slice(0, caret);
  const whole = before.slice(before.lastIndexOf("\n") + 1);
  if (whole.length > SCAN_LINE_MAX) return null;
  const line = whole;
  const m = TAIL_NAME.exec(line);
  if (!m) return null;
  const prefix = m[0];
  const head = line.slice(0, line.length - prefix.length);
  if (/[0-9.]$/.test(head)) return null;
  if ((head.match(/"/g) ?? []).length % 2 === 1) return null;
  if (trailingComment(`${head}x`) !== undefined || head.trimStart().startsWith("//")) return null;
  const prev = head.trimEnd();
  if (/[0-9]$/.test(prev) || /\bto$/.test(prev)) return null;
  const names = shelf
    .filter((d) => d.kind === "line")
    .map((d) => d.name)
    .filter((name) => name.startsWith(prefix) && !taken.has(name) && !FUNCTION_NAMES.has(name));
  return names.length > 0 ? { replaceFrom: caret - prefix.length, names } : null;
}

/**
 * 候補を確定する: 打ちかけを名前（関数なら `名前(`）に置き換え、定義の行をその行の上へ写す。
 * 打ちかけだけの行なら、その行を定義の行に置き換える
 */
export function applyDefinitionSuggestion(
  text: string,
  caret: number,
  replaceFrom: number,
  def: CalcDefinition,
): { text: string; caret: number } {
  const lineStart = text.lastIndexOf("\n", replaceFrom - 1) + 1;
  const nextBreak = text.indexOf("\n", caret);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const rest = text.slice(lineStart, replaceFrom) + text.slice(caret, lineEnd);
  if (rest.trim() === "") {
    // 名前だけを打っていた: その行を定義にして、次の行へ進む
    const tail = text.slice(lineEnd);
    const next = `${text.slice(0, lineStart)}${def.source}${tail.startsWith("\n") ? tail : `\n${tail}`}`;
    return { text: next, caret: lineStart + def.source.length + 1 };
  }
  const word = isFunctionDefinition(def) ? `${def.name}(` : def.name;
  const replaced = text.slice(0, replaceFrom) + word + text.slice(caret);
  const next = `${replaced.slice(0, lineStart)}${def.source}\n${replaced.slice(lineStart)}`;
  return { text: next, caret: replaceFrom + word.length + def.source.length + 1 };
}
