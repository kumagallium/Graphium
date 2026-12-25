// AI の改訂案で置き換わった表に、元の表のリンク・行内の画像・行の識別子を引き継ぐ（純関数）。
//
// 案の表は Markdown から作る。get_note の本文にはリンクの行き先も行内の画像も出ないので、
// AI は書き戻せない。引き継がずに比べると、文字が同じセルまで「リンクや画像を消す変更」になり、
// 既定で選ばれて消える。文字が同じセルは、元の中身を使う。

import { readTableSnapshot } from "../sharing/proposal-diff";
import {
  collectTableBlocks,
  readCellFullText,
  readCellImages,
  readCellLinks,
  withCellContentFrom,
} from "../table-meta/table-cells";
import { tableRowIdentityOfCell } from "../../lib/table-row-identity";

/** 文字に現れない中身（リンクの行き先・画像）があるか */
function hasExtras(cell: any): boolean {
  return readCellLinks(cell).length > 0 || readCellImages(cell).length > 0;
}

function sameText(a: any, b: any): boolean {
  return readCellFullText(a) === readCellFullText(b);
}

/** 行の鍵 → 行の位置（見出し行と空の鍵は入れない。同じ鍵が 2 行以上なら -1） */
function uniqueRows(rows: any[], keyOf: (cells: any[]) => string): Map<string, number> {
  const found = new Map<string, number>();
  rows.forEach((row, i) => {
    const key = i > 0 ? keyOf(row?.cells ?? []) : "";
    if (key) found.set(key, found.has(key) ? -1 : i);
  });
  return found;
}

function carryTable(base: any, next: any): any {
  const baseSnap = readTableSnapshot(base);
  const nextSnap = readTableSnapshot(next);
  if (!baseSnap || !nextSnap) return next;
  const baseRows: any[] = base.content.rows;
  const rows: any[] = next.content.rows.map((row: any) => ({ ...row, cells: [...(row?.cells ?? [])] }));
  // 両方にある列（見出しの文字で対応。空の見出しは位置）
  const shared = nextSnap.columns.flatMap((column) => {
    const from = baseSnap.columnByKey.get(column.key);
    return from ? [{ at: column.index, from: from.index }] : [];
  });

  /** 文字が同じで、案の側にリンクも画像も無いセルは、元の中身にする */
  const carryCells = (rowIndex: number, baseIndex: number): void => {
    for (const { at, from } of shared) {
      const before = baseRows[baseIndex]?.cells?.[from];
      const after = rows[rowIndex].cells[at];
      if (before && after && hasExtras(before) && !hasExtras(after) && sameText(before, after)) {
        rows[rowIndex].cells[at] = structuredClone(before);
      }
    }
  };
  carryCells(0, 0);

  // 識別子を持つ行は、案が作り直していない行。引き継ぎの対象にしない
  const kept = new Set(rows.slice(1).map((row) => tableRowIdentityOfCell(row.cells[0])).filter(Boolean));
  const used = new Set<number>();
  baseRows.forEach((row, i) => {
    const identity = tableRowIdentityOfCell(row?.cells?.[0]);
    if (i > 0 && identity && kept.has(identity)) used.add(i);
  });
  const rewritten = rows
    .map((_, i) => i)
    .filter((i) => i > 0 && !tableRowIdentityOfCell(rows[i].cells[0]));
  const takeBaseRow = (matches: (cells: any[]) => boolean): number => {
    const found = baseRows.findIndex((row, i) => i > 0 && !used.has(i) && matches(row?.cells ?? []));
    if (found > 0) used.add(found);
    return found;
  };

  // 先頭列どうしの対応。空の見出しは位置でしか対応が取れないので、見出しの空の列が増えた案
  // （先頭に番号の列などを足したかもしれない）では、対応していないとみなす
  const emptyHeaders = (columns: { name: string }[]) => columns.filter((c) => !c.name).length;
  const firstColumnShared =
    shared.some(({ at, from }) => at === 0 && from === 0) &&
    (baseSnap.columns[0].name !== "" || emptyHeaders(nextSnap.columns) <= emptyHeaders(baseSnap.columns));
  // 先頭列の見出し名を変えただけ（列の数と、ほかの列の見出しはそのまま）
  const firstColumnRenamed =
    nextSnap.columns.length === baseSnap.columns.length &&
    !baseSnap.columnByKey.has(nextSnap.columns[0].key) &&
    !nextSnap.columnByKey.has(baseSnap.columns[0].key) &&
    nextSnap.columns.slice(1).every((column, i) => column.key === baseSnap.columns[i + 1].key);

  // 1) 文字がすべて同じ行は、元の行（識別子も）をそのまま使う。
  // 比べられない元の列（消えた列・名前が変わった列）があると、値だけ違う別の行が同じに見える。
  // そのときは、比べる列の文字の組が元の表にも案の表にも 1 行ずつのときか、
  // 候補の行のリンクと画像がすべて同じ（どれを選んでも同じ）で、案の行が候補より多くないときだけ引き当てる
  const allCompared = baseSnap.columns.every((column) => shared.some(({ from }) => from === column.index));
  const textsOf = (side: "at" | "from") => (cells: any[]) =>
    JSON.stringify(shared.map((c) => readCellFullText(cells[c[side]])));
  const baseByTexts = uniqueRows(baseRows, textsOf("from"));
  const nextByTexts = uniqueRows(rows, textsOf("at"));
  const restored = new Set<number>();
  const extrasOf = (cells: any[]) => JSON.stringify(cells.map((c) => [readCellLinks(c), readCellImages(c)]));
  const candidates = baseRows.map((_, i) => i).filter((i) => i > 0 && !used.has(i));
  const interchangeable = (texts: string): boolean => {
    const same = candidates.filter((i) => textsOf("from")(baseRows[i]?.cells ?? []) === texts);
    const wanted = rewritten.filter((i) => textsOf("at")(rows[i].cells) === texts);
    return wanted.length <= same.length && new Set(same.map((i) => extrasOf(baseRows[i]?.cells ?? []))).size === 1;
  };
  for (const i of firstColumnShared ? rewritten : []) {
    const texts = textsOf("at")(rows[i].cells);
    const single = nextByTexts.get(texts) === i && (baseByTexts.get(texts) ?? -1) >= 0;
    if (!allCompared && !single && !interchangeable(texts)) continue;
    const from = takeBaseRow(
      (cells) => cells.some(hasExtras) && shared.every((c) => sameText(cells[c.from], rows[i].cells[c.at])),
    );
    if (from < 0) continue;
    for (const c of shared) {
      const before = baseRows[from].cells[c.from];
      const after = rows[i].cells[c.at];
      if (!before) continue;
      // 案がリンクを書いたセルは案の中身にして、識別子とセルの設定だけ元に合わせる
      rows[i].cells[c.at] = hasExtras(after) ? withCellContentFrom(before, after) : structuredClone(before);
    }
    restored.add(i);
  }

  // 2) 書き換わった行は、先頭セルの文字が同じ行から、文字が同じセルだけ引き継ぐ。
  // 別の行の行き先を付けないため、先頭列どうしが対応していて、その文字の行が元の表にも案の表にも
  // 1 行ずつのときだけ引き当てる（行の位置では引き当てない）。引き継がなかった行は差分に出る
  const labelOf = (cells: any[]) => readCellFullText(cells[0]);
  const baseByLabel = uniqueRows(baseRows, labelOf);
  const nextByLabel = uniqueRows(rows, labelOf);
  for (const i of firstColumnShared || firstColumnRenamed ? rewritten : []) {
    if (restored.has(i)) continue;
    const label = readCellFullText(rows[i].cells[0]);
    const from = baseByLabel.get(label) ?? -1;
    if (nextByLabel.get(label) === i && from > 0 && !used.has(from)) carryCells(i, from);
  }

  return { ...next, content: { ...next.content, rows } };
}

/** 案のブロックの写しを返す（表以外と、元に同じ id の表が無いものは変えない） */
export function carryOverTableExtras(baseBlocks: unknown[], proposedBlocks: unknown[]): unknown[] {
  const tables = collectTableBlocks(baseBlocks as any[]);
  const visit = (blocks: any[]): any[] =>
    blocks.map((block) => {
      if (!block || typeof block !== "object") return block;
      const base = block.type === "table" ? tables.get(block.id) : undefined;
      const out = base ? carryTable(base, block) : block;
      return Array.isArray(out.children) && out.children.length > 0
        ? { ...out, children: visit(out.children) }
        : out;
    });
  return visit(proposedBlocks as any[]);
}
