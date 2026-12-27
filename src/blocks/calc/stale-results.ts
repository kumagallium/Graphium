// 保存してある答えが、いまの入力のものかを見分ける
//
// 評価に失敗したとき、前の入力の答えを新しい入力の答えのように残さないための判定。
// 入力は、自分の式・上の計算から借りる行・式が名前を書いている表の中身

import type { TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";
import { ownGet } from "../../lib/own-table";

export type CalcInputs = {
  draft: string;
  /** 借りる行の署名。null はまだ見ていない */
  borrowed: string | null;
  /** 表の名前 → 中身の署名 */
  tables: Map<string, string>;
};

export function readCalcInputs(
  draft: string,
  borrowed: string,
  fullSource: string,
  tables: TableColumnsIndex | null,
  rowNames: TableRowNamesIndex | null,
): CalcInputs {
  const read = new Map<string, string>();
  for (const [name, columns] of Object.entries(tables ?? {})) {
    // 式に名前が出てこない表は、答えに関わらない
    if (fullSource.includes(name)) read.set(name, JSON.stringify([columns, ownGet(rowNames, name) ?? null]));
  }
  return { draft, borrowed, tables: read };
}

/**
 * まだ見ていない入力を、答えの前提として覚える。ノートを開いた直後は、表が後から届くので、
 * 「現れた」ことは変化に数えない。式が違うあいだは足さない（前の式の入力を混ぜない）
 */
export function noteCalcInputs(base: CalcInputs, now: CalcInputs): void {
  if (base.draft !== now.draft) return;
  base.borrowed ??= now.borrowed;
  for (const [name, signature] of now.tables) {
    if (!base.tables.has(name)) base.tables.set(name, signature);
  }
}

/** 答えを出したときの入力から変わったか（表が消えた・改名されたのも変化） */
export function calcInputsChanged(base: CalcInputs, now: CalcInputs): boolean {
  if (base.draft !== now.draft) return true;
  if (base.borrowed !== null && base.borrowed !== now.borrowed) return true;
  return [...base.tables].some(([name, signature]) => now.tables.get(name) !== signature);
}

/** 何も見ていない状態（開いた直後・外から式と答えが一緒に届いたとき。答えだけが届いたときは使わない） */
export function unseenCalcInputs(draft: string): CalcInputs {
  return { draft, borrowed: null, tables: new Map() };
}
