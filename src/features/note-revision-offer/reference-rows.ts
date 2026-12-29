// 改訂案の、本文の番号 [n] と参考文献の一覧の行を一緒に決める（純粋な関数）。
//
// 本文の直しと一覧の行は別々の変更として出るので、片方だけを取り込むと、行の無い番号や
// どこからも引いていない行が残る。番号のある直しを取り込むときは、その行も一緒に取り込む。
// 動かすのは、今回の操作で変わった直しが引いている行だけ（利用者が自分で選んだ行には触らない）。

import { citedNumbers, findReferenceSection, inlineTextOf, referenceRowNumber } from "../../lib/note-references";
import type { ProposalDiff, TableCellChange } from "../sharing/proposal-diff";
import { isChangeSelectable } from "../sharing/proposal-selection";

/** 差分の項目が選ばれているか・残っているか。表のセルは、表の項目の id を tableId で渡す */
export type ItemState = (id: string, tableId?: string) => boolean;

/** ids に入っているか（表を丸ごと選んだときは、中のセルも） */
export const inSet = (ids: ReadonlySet<string>): ItemState => (id, tableId) => ids.has(id) || (tableId !== undefined && ids.has(tableId));
/** ids でやめていないか */
export const notIn = (ids: ReadonlySet<string>): ItemState => (id, tableId) => !inSet(ids)(id, tableId);

type Added = {
  /** 案が足す一覧の行（番号 → 差分の項目の id） */
  rows: Map<number, string>;
  /** 案が足す見出し */
  heading: string | null;
  /** 一覧の行のほかの変更と、案の側で使っている番号。表はセルごと */
  cites: { id: string; tableId?: string; numbers: Set<number> }[];
};

function cellNumbers(cell: TableCellChange): Set<number> {
  if (cell.kind === "rowRemoved" || cell.kind === "columnRemoved") return new Set();
  const texts = cell.kind === "cellModified" ? [cell.after] : ["column" in cell ? cell.column : "", ...cell.cells];
  return citedNumbers(texts.map((text) => ({ type: "text", text })));
}

function read(diff: ProposalDiff, theirs: readonly any[]): Added | null {
  const section = findReferenceSection(theirs);
  if (!section) return null;
  const added = new Map(diff.blocks.filter((c) => c.kind === "added" && c.by === "theirs").map((c) => [c.blockId, c.id]));
  const rows = new Map<number, string>();
  for (const block of theirs.slice(section.heading + 1, section.end)) {
    const id = added.get(block?.id);
    const number = referenceRowNumber(inlineTextOf(block?.content));
    if (id && number !== null) rows.set(number, id);
  }
  if (rows.size === 0) return null;
  const own = new Set(rows.values());
  const byId = new Map<string, any>();
  const walk = (list: readonly any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      byId.set(b.id, b);
      if (Array.isArray(b.children)) walk(b.children);
    }
  };
  walk(theirs);
  return {
    rows,
    heading: added.get(theirs[section.heading]?.id) ?? null,
    cites: diff.blocks
      .filter((c) => c.kind !== "removed" && !own.has(c.id))
      .flatMap((c): Added["cites"] => {
        if (c.cells?.length) {
          return c.cells.filter((cell) => isChangeSelectable(cell.by)).map((cell) => ({ id: cell.id, tableId: c.id, numbers: cellNumbers(cell) }));
        }
        // 下の段は自分の項目を持つので、このブロックの中身だけを見る
        return isChangeSelectable(c.by) ? [{ id: c.id, numbers: citedNumbers({ ...byId.get(c.blockId), children: [] }) }] : [];
      }),
  };
}

/** was では選ばれておらず is で選ばれた直しが引く、一覧の行（と見出し）の項目 id。やめた行（skip）は足さない */
export function referenceRowsFor(
  diff: ProposalDiff,
  theirs: readonly any[],
  is: ItemState,
  { was = () => false, skip = () => false }: { was?: ItemState; skip?: ItemState } = {},
): string[] {
  const added = read(diff, theirs);
  if (!added) return [];
  const rows = new Set<string>();
  for (const c of added.cites) {
    if (!is(c.id, c.tableId) || was(c.id, c.tableId)) continue;
    for (const n of c.numbers) {
      const row = added.rows.get(n);
      if (row && !skip(row)) rows.add(row);
    }
  }
  const takesRow = rows.size > 0 || [...added.rows.values()].some((id) => is(id) && !was(id));
  if (takesRow && added.heading && !skip(added.heading)) rows.add(added.heading);
  return [...rows].filter((id) => !is(id));
}

/**
 * was では残っていて is で残っていない直しだけが引いていた、一覧の行（1 行も残らなければ見出しも）。
 * mine は、いまのノートの 1 ページ目のブロック
 */
export function orphanReferenceRows(diff: ProposalDiff, mine: readonly any[], theirs: readonly any[], was: ItemState, is: ItemState): string[] {
  const added = read(diff, theirs);
  if (!added) return [];
  const still = citedNumbers(mine);
  const lost = new Set<number>();
  for (const c of added.cites) {
    if (is(c.id, c.tableId)) for (const n of c.numbers) still.add(n);
    else if (was(c.id, c.tableId)) for (const n of c.numbers) lost.add(n);
  }
  const out = [...lost].flatMap((n) => {
    const row = added.rows.get(n);
    return row && !still.has(n) && is(row) ? [row] : [];
  });
  if (out.length > 0 && added.heading && is(added.heading) && ![...added.rows.values()].some((id) => !out.includes(id) && is(id))) {
    out.push(added.heading);
  }
  return out;
}
