// 欄からの書き込み。表はフローチャートのパネルと同じ関数（table-row-edit.ts）、
// 本文の印は renameInlineEntity を通す（どちらも ⌘Z で戻る）。

import { renameInlineEntity } from "../../features/inline-label/entity-edit";
import {
  addTableColumn,
  appendEntityRowToTable,
  ensureParameterTable,
  readTable,
  renameTableColumn,
  setTableCellAt,
} from "../../features/network-graph/table-row-edit";
import { findBlock, joinAttrText, type CondRow, type EntityRow } from "./step-fields";
import { findLabeledTableInStep } from "./step-io";

export type FieldsContext = {
  editor: any;
  stepId: string;
  labels: () => Map<string, string>;
  setLabel: (blockId: string, label: string) => void;
  /** 列の名前（i18n 済み） */
  nameColumn: string;
  amountColumn: string;
};

export function renameEntityRow(ctx: FieldsContext, row: EntityRow, name: string): void {
  const next = name.trim();
  // 名前の無い行は作らない（行を消すのは「表で開く」から）
  if (!next || next === row.name) return;
  if (row.table) setTableCellAt(ctx.editor, row.table.tableId, row.table.rowIndex, 0, next);
  // 1 行にまとめた本文の印も同じ名前にする（残すと 2 行に割れる）
  for (const id of row.markIds) renameInlineEntity(ctx.editor, id, next);
}

export function setEntityValue(ctx: FieldsContext, row: EntityRow, value: string): void {
  if (!row.table) return;
  const next = value.trim();
  if (next === row.value) return;
  const { tableId, rowIndex } = row.table;
  if ((readTable(ctx.editor, tableId)?.headers.length ?? 0) < 2) {
    if (!next) return;
    addTableColumn(ctx.editor, tableId, ctx.amountColumn);
  }
  setTableCellAt(ctx.editor, tableId, rowIndex, 1, next);
}

/** 本文の印の文字を直す */
export function renameMark(ctx: FieldsContext, entityId: string, text: string): void {
  if (text.trim()) renameInlineEntity(ctx.editor, entityId, text.trim());
}

export function renameCondition(ctx: FieldsContext, row: CondRow, name: string): void {
  const next = name.trim();
  if (next === row.name) return;
  if (row.table) {
    if (next) renameTableColumn(ctx.editor, row.table.tableId, row.table.colIndex, next);
  } else if (row.mark) {
    renameMark(ctx, row.mark.entityId, joinAttrText(row.mark.text, next, row.value));
  }
}

export function setConditionValue(ctx: FieldsContext, row: CondRow, value: string): void {
  const next = value.trim();
  if (next === row.value) return;
  if (row.table) {
    setTableCellAt(ctx.editor, row.table.tableId, 0, row.table.colIndex, next);
  } else if (row.mark && next) {
    renameMark(ctx, row.mark.entityId, joinAttrText(row.mark.text, row.name, next));
  }
}

/**
 * 表を新しく作ると、ステップの唯一の空段落が表に置き換わる。表は隠れるので、
 * そのままだとステップに文章を書く行が無くなる。空段落を 1 つ戻す
 */
function keepWritingLine(ctx: FieldsContext): void {
  const children: any[] = findBlock(ctx.editor.document ?? [], ctx.stepId)?.children ?? [];
  if (children.length === 0 || children.some((c) => c.type !== "table")) return;
  try {
    ctx.editor.insertBlocks([{ type: "paragraph" }], children[children.length - 1].id, "after");
  } catch {
    // 書く行が足せなくても、欄への追加は済んでいる
  }
}

export function addEntity(
  ctx: FieldsContext,
  kind: "material" | "output",
  name: string,
  value: string,
): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  const result = appendEntityRowToTable(
    ctx.editor,
    ctx.stepId,
    trimmed,
    (id) => findLabeledTableInStep(ctx.editor.document ?? [], ctx.labels(), id, kind),
    ctx.nameColumn,
  );
  if (!result) return;
  if (result.created) ctx.setLabel(result.tableBlockId, kind);
  if (value.trim()) {
    const table = readTable(ctx.editor, result.tableBlockId);
    const rowIndex = table?.rows.findIndex((r) => r[0] === trimmed) ?? -1;
    if (table && rowIndex >= 0 && !table.rows[rowIndex][1]) {
      if (table.headers.length < 2) addTableColumn(ctx.editor, result.tableBlockId, ctx.amountColumn);
      setTableCellAt(ctx.editor, result.tableBlockId, rowIndex, 1, value.trim());
    }
  }
  if (result.created) keepWritingLine(ctx);
}

export function addCondition(ctx: FieldsContext, name: string, value: string): void {
  const key = name.trim();
  if (!key) return;
  const result = ensureParameterTable(ctx.editor, ctx.stepId, key, (id) =>
    findLabeledTableInStep(ctx.editor.document ?? [], ctx.labels(), id, "attribute"),
  );
  if (!result) return;
  if (result.created) ctx.setLabel(result.tableBlockId, "attribute");
  let table = readTable(ctx.editor, result.tableBlockId);
  let col = table?.headers.indexOf(key) ?? -1;
  if (table && col < 0 && !result.created) {
    col = table.headers.length;
    addTableColumn(ctx.editor, result.tableBlockId, key);
    table = readTable(ctx.editor, result.tableBlockId);
  }
  if (result.created) col = 0;
  if (value.trim() && col >= 0 && !table?.rows[0]?.[col]) {
    setTableCellAt(ctx.editor, result.tableBlockId, 0, col, value.trim());
  }
  if (result.created) keepWritingLine(ctx);
}

/** 文章を書く行を作り、カーソルを置く（案内を押したとき） */
export function startWritingLine(ctx: FieldsContext): void {
  const { editor, stepId } = ctx;
  const children = () => (findBlock(editor.document ?? [], stepId)?.children ?? []) as any[];
  const before = children();
  if (before.length > 0) {
    editor.insertBlocks([{ type: "paragraph" }], before[before.length - 1].id, "after");
  } else {
    editor.updateBlock(stepId, { children: [{ type: "paragraph" }] });
  }
  const after = children();
  const line = after[after.length - 1];
  if (!line) return;
  editor.setTextCursorPosition(line.id, "end");
  editor.focus();
}
