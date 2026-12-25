// 選択肢の列（ColumnType "select"）の純関数
//
// 決まった候補から選んで入れるための入力の手助けで、値の検証ではない。セルはただの文字のままで、
// 一覧に無い値もそのまま書ける（一覧を直しても、書いてある値は変えない）。
// 一覧は TableMeta.choices に列名で持つ。

import { columnTypeEntries, columnTypesOf, type TableMeta } from "./types";

/** 一覧に持てる数と、1 件の長さの上限（取り込んだノートの異常な一覧で画面を止めない） */
export const MAX_CHOICES = 200;
export const MAX_CHOICE_LENGTH = 100;

/** 前後の空白を落とし、空・重複・長すぎるもの・文字でないものを除く。並びは保つ */
export function normalizeChoices(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out = new Set<string>();
  for (const v of input) {
    if (typeof v !== "string") continue;
    const s = v.replace(/\s+/g, " ").trim();
    if (s === "" || s.length > MAX_CHOICE_LENGTH) continue;
    out.add(s);
    if (out.size >= MAX_CHOICES) break;
  }
  return [...out];
}

// 列名は利用者の文字なので、"constructor" などで継承したものを引かない
const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

/** 列の選択肢。選択肢の列でなければ null（一覧がまだ空の列は []） */
export function columnChoices(meta: TableMeta | undefined, columnName: string): string[] | null {
  const columns = meta?.columns;
  if (!columnName || !columns || !hasOwn(columns, columnName)) return null;
  if (!columnTypesOf(columns, columnName).includes("select")) return null;
  const choices = meta?.choices;
  return normalizeChoices(choices && hasOwn(choices, columnName) ? choices[columnName] : []);
}

/** 選択肢の列の名前 */
export function selectColumnNames(meta: TableMeta | undefined): string[] {
  return columnTypeEntries(meta?.columns)
    .filter(([name, types]) => name !== "" && types.includes("select"))
    .map(([name]) => name);
}

/**
 * セルに出す候補。
 * - items: 打った文字で絞った一覧。打っていない（typed = false）か、打った文字が一覧の 1 つと同じなら全部
 * - add: 一覧に無い値が書いてあるとき、一覧に足せる値
 */
export function choiceSuggestions(
  choices: string[],
  text: string,
  typed: boolean,
): { items: string[]; add: string | null } {
  const value = normalizeChoices([text])[0] ?? "";
  const exact = choices.includes(value);
  const needle = value.toLowerCase();
  const items =
    !typed || needle === "" || exact ? choices : choices.filter((c) => c.toLowerCase().includes(needle));
  return { items, add: value !== "" && !exact && choices.length < MAX_CHOICES ? value : null };
}

// ── 見出しの改名・列の削除への追従 ──────────────────────────────

/** 直近の見出しと、選択肢の列がどこにあったか */
export type SelectColumnTrack = { headers: string[]; positions: Map<string, number> };

/**
 * 見出しの変化から、選択肢の列の改名・削除を読み取る。
 * 見出しが空・ほかの列と同じ名前のうちは打ち直しの途中とみなし、位置だけ覚えて何もしない
 */
export function followSelectColumns(
  prev: SelectColumnTrack | undefined,
  headers: string[],
  names: string[],
): { track: SelectColumnTrack; renamed: [from: string, to: string][]; removed: string[] } {
  const count = (list: string[], v: string) => list.filter((h) => h === v).length;
  const positions = new Map<string, number>();
  const renamed: [string, string][] = [];
  const removed: string[] = [];
  for (const name of names) {
    if (headers.includes(name)) {
      positions.set(name, headers.indexOf(name));
      continue;
    }
    const at = prev?.positions.get(name);
    if (!prev || at === undefined) continue; // 開いたときから見出しに無い。どの列か決められない
    const last = prev.headers[at] ?? "";
    if (headers.length < prev.headers.length && !headers.includes(last)) {
      removed.push(name);
      continue;
    }
    const index =
      last !== "" && count(prev.headers, last) === 1 && count(headers, last) === 1
        ? headers.indexOf(last)
        : Math.min(at, headers.length - 1);
    const current = headers[index] ?? "";
    if (current !== "" && current !== last && count(headers, current) === 1 && !names.includes(current)) {
      renamed.push([name, current]);
      positions.set(current, index);
    } else {
      positions.set(name, index);
    }
  }
  return { track: { headers, positions }, renamed, removed };
}

// ── カーソルのあるセル ────────────────────────────────────────

export type CaretCell = {
  blockId: string;
  /** 見出しが 0 */
  row: number;
  col: number;
  header: string;
  text: string;
  /** セルの位置（nodeDOM に渡す）と、中身の範囲 */
  pos: number;
  from: number;
  to: number;
};

/** カーソル（範囲選択でない）があるデータ行のセル。表の外・見出しの行・複数段落のセルなら null */
export function caretCell(state: any): CaretCell | null {
  const { $from, empty } = state.selection;
  if (!empty) return null;
  let depth = $from.depth;
  while (depth > 0 && !["cell", "header_cell"].includes($from.node(depth).type.spec.tableRole ?? "")) depth--;
  if (depth < 3) return null;
  const cell = $from.node(depth);
  const table = $from.node(depth - 2);
  const blockId = $from.node(depth - 3).attrs?.id;
  const row = $from.index(depth - 2);
  const col = $from.index(depth - 1);
  if (typeof blockId !== "string" || row === 0 || cell.childCount !== 1) return null;
  const headerRow = table.firstChild;
  if (!headerRow || col >= headerRow.childCount) return null;
  const from = $from.start(depth) + 1;
  return {
    blockId,
    row,
    col,
    header: headerRow.child(col).textContent.trim(),
    text: cell.textContent.trim(),
    pos: $from.before(depth),
    from,
    to: from + cell.firstChild.content.size,
  };
}

/** セルの中身を選んだ値に置き換え、カーソルを末尾に置く（1 回の ⌘Z で戻る） */
export function writeCaretCell(view: any, cell: CaretCell, value: string): void {
  const { state } = view;
  // 行の同一性など、もとの文字に付いている印は insertText が引き継ぐ
  view.dispatch(state.tr.insertText(value, cell.from, cell.to).scrollIntoView());
}
