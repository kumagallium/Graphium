// ステップから新しいノートが生えたとき、親の計画ノートの表にも行を足す（提案・試作）。
//
// 計画ノートは、表の行 = ノート、で作業の並びを持つ（plan-flow.ts）。ノートを分けたり、
// 続きを新しいノートで書いたりすると、新しいノートは計画の表に行が無いので、計画から
// 辿れなくなる。元のノートの行のすぐ下に、新しいノートの行を足す。
//
// ここは文書どうしの計算だけを行い、保存には触れない（呼び出し側は use-file-manager）。

import type { GraphiumDocument, TableMeta } from "../../lib/document-types";
import {
  collectOperationRows,
  normalizeOperationName,
  type OperationRow,
} from "../network-graph/plan-flow";
import { readCellText } from "../table-meta/table-cells";
import { findColumnNameByType } from "../table-meta/types";
import { TABLE_ROW_IDENTITY_STYLE } from "../../lib/table-row-identity";

function findTable(blocks: readonly any[], id: string): any | null {
  for (const block of blocks) {
    if (block?.id === id) return block;
    const hit = Array.isArray(block?.children) ? findTable(block.children, id) : null;
    if (hit) return hit;
  }
  return null;
}

/**
 * 見本のセルと同じ形で、文字だけを入れ替えたセル。「@」で始まる名前（ノートへのリンク）は必ず青くする。
 * keepStyles のときは文字の色などを引き継ぐ（ノートのある行の名前は青い）。行の id は引き継がない
 */
function cellLike(like: any, text: string, keepStyles = false): any {
  const inlines: any[] = Array.isArray(like) ? like : (like?.content ?? []);
  const { [TABLE_ROW_IDENTITY_STYLE]: _identity, ...styles } = (keepStyles
    ? (inlines.find((inline) => inline?.type === "text")?.styles ?? {})
    : {}) as Record<string, unknown>;
  if (text.startsWith("@")) styles.textColor = "blue";
  const content = text ? [{ type: "text", text, styles }] : [];
  if (like && !Array.isArray(like) && like.type === "tableCell") return { ...like, content };
  return content;
}

/**
 * 計画ノート plan の表で、sourceNoteId の行のすぐ下に newNoteId の行を足した文書を返す。
 * 行が無ければ null（plan は変えない）。同じノートの行がすでにあれば足さない
 */
export function addPlanRowBelow(
  plan: GraphiumDocument,
  sourceNoteId: string,
  newNoteId: string,
  newTitle: string,
): GraphiumDocument | null {
  const rows = collectOperationRows(plan);
  if (rows.some((row) => row.noteId === newNoteId)) return null;
  const sources = rows.filter((row) => row.noteId === sourceNoteId);
  if (sources.length === 0) return null;

  const doc = structuredClone(plan);
  const page = doc.pages[0];
  const names = new Set(rows.map((row) => normalizeOperationName(row.name)));
  // 行の名前は表の中で 1 つずつ。重なるときは番号を付ける
  let name = newTitle.trim();
  for (let n = 2; names.has(normalizeOperationName(name)); n++) name = `${newTitle.trim()} (${n})`;

  // 同じ表に 2 行あっても、足すのは表ごとに 1 行（下の行から足すと、上の行の位置がずれない）
  const byTable = new Map<string, OperationRow>();
  for (const row of sources) if (!byTable.has(row.tableBlockId)) byTable.set(row.tableBlockId, row);
  const tableMeta: Record<string, TableMeta> = { ...(page.tableMeta ?? {}) };
  let added = false;
  for (const [tableBlockId, source] of byTable) {
    // 名前を 2 つの表で使うと、どちらかが「同じ名前」の扱いになる。足すのは最初の表だけ
    if (added) break;
    const table = findTable(page.blocks ?? [], tableBlockId);
    const tableRows: any[] | undefined = table?.content?.rows;
    const sourceRow = tableRows?.[source.rowIndex];
    if (!tableRows || !sourceRow) continue;
    const meta = tableMeta[tableBlockId] ?? {};
    const header: any[] = tableRows[0]?.cells ?? [];
    const plannedColumn = findColumnNameByType(meta, "planned-input");
    const at = source.name.trim().startsWith("@");
    const cells = (sourceRow.cells as any[]).map((cell, i) => {
      if (i === 0) return cellLike(cell, at ? `@${name}` : name, true);
      // 「入力元」の列があれば、元の行を入力元にする（計画の図で線がつながる）
      if (plannedColumn && readCellText(header[i]) === plannedColumn) {
        return cellLike(cell, normalizeOperationNameKeepCase(source.name));
      }
      return cellLike(cell, "");
    });
    tableRows.splice(source.rowIndex + 1, 0, { ...sourceRow, cells });
    tableMeta[tableBlockId] = {
      ...meta,
      noteLinks: { ...(meta.noteLinks ?? {}), [name]: newNoteId, [`@${name}`]: newNoteId },
    };
    doc.noteLinks = [
      ...(doc.noteLinks ?? []),
      { targetNoteId: newNoteId, sourceBlockId: tableBlockId, type: "derived_from" },
    ];
    added = true;
  }
  if (!added) return null;
  page.tableMeta = tableMeta;
  return doc;
}

/** 先頭の "@" を外した行の名前（大文字・小文字はそのまま） */
function normalizeOperationNameKeepCase(name: string): string {
  const trimmed = name.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
}

/**
 * addPlanRowBelow で足した行を取り除いた文書を返す（「元に戻す」用）。
 * noteId の行が無ければ null。条件などを書き足した行は残し、ノートとのつながりだけを外す
 */
export function removePlanRowsOf(plan: GraphiumDocument, noteId: string): GraphiumDocument | null {
  const rows = collectOperationRows(plan).filter((row) => row.noteId === noteId);
  if (rows.length === 0) return null;
  const doc = structuredClone(plan);
  const page = doc.pages[0];
  // 下の行から外す（上の行の位置がずれない）
  for (const row of [...rows].sort((a, b) => b.rowIndex - a.rowIndex)) {
    const tableRows: any[] | undefined = findTable(page.blocks ?? [], row.tableBlockId)?.content?.rows;
    const header: any[] = tableRows?.[0]?.cells ?? [];
    const plannedColumn = findColumnNameByType(page.tableMeta?.[row.tableBlockId] ?? {}, "planned-input");
    const written = ((tableRows?.[row.rowIndex]?.cells ?? []) as any[]).some(
      (cell, i) => i > 0 && readCellText(cell).trim() !== "" && readCellText(header[i]) !== plannedColumn,
    );
    if (!written) tableRows?.splice(row.rowIndex, 1);
  }
  if (page.tableMeta) {
    for (const [tableBlockId, meta] of Object.entries(page.tableMeta)) {
      if (!meta.noteLinks) continue;
      const kept = Object.fromEntries(Object.entries(meta.noteLinks).filter(([, id]) => id !== noteId));
      page.tableMeta[tableBlockId] = { ...meta, noteLinks: kept };
    }
  }
  const noteLinks = (doc.noteLinks ?? []).filter((link) => link.targetNoteId !== noteId);
  doc.noteLinks = noteLinks.length > 0 ? noteLinks : undefined;
  return doc;
}
