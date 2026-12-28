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

/**
 * 中身がまだ届いていないデータ表の名前。
 *
 * データ表は素材を読み終えるまで「無い表」として配られる（table-scope.ts）。名前とブロック ID は
 * 先に配られるので、名前はあるのに中身が無いデータ表を「読み込み中」とみなす。
 * 一覧がまだ配られていないときは分からないので、空を返す
 */
export function pendingDataTableNames(
  tableBlockIds: Record<string, string> | null | undefined,
  dataTableBlockIds: readonly string[] | null | undefined,
  tables: TableColumnsIndex | null,
): string[] {
  if (!tableBlockIds || !dataTableBlockIds || !tables) return [];
  const dataTables = new Set(dataTableBlockIds);
  return Object.entries(tableBlockIds)
    .filter(([name, blockId]) => dataTables.has(blockId) && ownGet(tables, name) === undefined)
    .map(([name]) => name);
}

/**
 * 開いただけのノートで、式が読むデータ表の到着を待つか。
 *
 * 待たずに評価すると「表が見つかりません」が答えとして保存され、表が届くと正しい答えで
 * もう一度保存される。利用者は何も編集していないのに、ノートが 2 回保存されて版が 2 つ増える。
 * 記録してある答えがあり、開いてから式が一度も変わっていないときだけ待つ（式を直した・外から式が
 * 届いた・実行を押したときは待たない。待つと、前の式の答えを新しい式の答えのように見せてしまう）
 */
export function shouldWaitForTables(args: {
  untouched: boolean;
  hasSavedResults: boolean;
  manualRun: boolean;
  fullSource: string;
  pendingTables: readonly string[];
}): boolean {
  if (args.manualRun || !args.hasSavedResults || !args.untouched) return false;
  return args.pendingTables.some((name) => args.fullSource.includes(name));
}
