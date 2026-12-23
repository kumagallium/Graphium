// 欄からの書き込み。表はフローチャートのパネルと同じ関数（table-row-edit.ts）、
// 本文の印は renameInlineEntity を通す（どちらも ⌘Z で戻る）。

import { removeInlineEntity, renameInlineEntity } from "../../features/inline-label/entity-edit";
import {
  addTableColumn,
  addTableRow,
  appendEntityRowToTable,
  ensureParameterTable,
  readTable,
  removeTableColumn,
  removeTableRowAt,
  renameTableColumn,
  setTableCellAt,
} from "../../features/network-graph/table-row-edit";
import { splitAttrLabel } from "../../features/network-graph/activity-graph-adapter";
import { findBlock, joinAttrText, type CondRow, type EntityRow, type Stages } from "./step-fields";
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
  transact(ctx.editor, () => {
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
  });
}

export function addCondition(ctx: FieldsContext, name: string, value: string): void {
  transact(ctx.editor, () => {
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
  });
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

/** 複数の書き換えを 1 回の取り消しにまとめる */
function transact(editor: any, run: () => void): void {
  if (editor.transact) editor.transact(run);
  else run();
}

/** 表の列に値を書く。列が無ければ足す。1 列目（名前の列）には書かない */
function writeParam(editor: any, tableId: string, rowIndex: number, key: string, value: string): void {
  const headers = readTable(editor, tableId)?.headers;
  if (!headers) return;
  let col = headers.indexOf(key, 1);
  if (col < 0) {
    if (!addTableColumn(editor, tableId, key)) return;
    col = headers.length;
  }
  setTableCellAt(editor, tableId, rowIndex, col, value);
}

/**
 * 物に項目（純度・ロットなど）を足す。本文の印だけの行は、印を残したまま表に行を作る
 * （フローチャートの onMoveEntityToTable と同じ考え方。同名は 1 つにまとまる）。
 */
export function addEntityParam(ctx: FieldsContext, row: EntityRow, name: string, value: string): void {
  const key = name.trim();
  const next = value.trim();
  if (!key) return;
  const { editor, stepId } = ctx;
  if (row.table) {
    // 空にするのは、列がもうあるときだけ（空のまま列を増やさない）
    if (!next && !readTable(editor, row.table.tableId)?.headers.includes(key, 1)) return;
    writeParam(editor, row.table.tableId, row.table.rowIndex, key, next);
    return;
  }
  if (!next) return;
  let created = false;
  transact(editor, () => {
    const result = appendEntityRowToTable(
      editor,
      stepId,
      row.name,
      (id) => findLabeledTableInStep(editor.document ?? [], ctx.labels(), id, row.kind),
      ctx.nameColumn,
    );
    if (!result) return;
    created = result.created;
    if (result.created) ctx.setLabel(result.tableBlockId, row.kind);
    const rowIndex = readTable(editor, result.tableBlockId)?.rows.findIndex((r) => r[0] === row.name) ?? -1;
    if (rowIndex < 0) return;
    // 値の印は列へ移す（印を残すと同じ事実が 2 回数えられる）。本文の文字は残す
    for (const attr of row.attrs) {
      const parsed = splitAttrLabel(attr.text);
      writeParam(editor, result.tableBlockId, rowIndex, parsed.key ?? ctx.amountColumn, parsed.value);
      removeInlineEntity(editor, attr.entityId, { keepText: true });
    }
    writeParam(editor, result.tableBlockId, rowIndex, key, next);
    if (created) keepWritingLine(ctx);
  });
}

export function setExtraValue(ctx: FieldsContext, row: EntityRow, colIndex: number, value: string): void {
  if (row.table) setTableCellAt(ctx.editor, row.table.tableId, row.table.rowIndex, colIndex, value.trim());
}

/** 中身の残らない表は隠せず見出しだけが出るので、表ごと消す */
function removeIfEmpty(editor: any, tableId: string): void {
  const table = readTable(editor, tableId);
  if (table && !table.rows.some((r) => r.some((c) => c.trim()))) editor.removeBlocks([tableId]);
}

/**
 * 物の行を消す。表の行は行ごと、本文の印は印だけを外して文字は残す
 * （値の印も外す。残すと、持ち主を失って条件に移ってしまう）
 */
export function removeEntityRow(ctx: FieldsContext, row: EntityRow): void {
  const { editor } = ctx;
  transact(editor, () => {
    if (row.table) {
      removeTableRowAt(editor, row.table.tableId, row.table.rowIndex);
      removeIfEmpty(editor, row.table.tableId);
    }
    for (const id of [...row.markIds, ...row.attrs.map((a) => a.entityId)]) {
      removeInlineEntity(editor, id, { keepText: true });
    }
  });
}

/** 条件を消す。表は列ごと、本文の印は印だけを外す */
export function removeCondition(ctx: FieldsContext, row: CondRow): void {
  const { editor } = ctx;
  transact(editor, () => {
    if (row.table) {
      const { tableId, colIndex } = row.table;
      // 最後の 1 列は列として消せないので、表ごと
      if (removeTableColumn(editor, tableId, colIndex)) removeIfEmpty(editor, tableId);
      else editor.removeBlocks([tableId]);
    }
    for (const id of [...(row.markIds ?? []), ...(row.mark ? [row.mark.entityId] : [])]) {
      removeInlineEntity(editor, id, { keepText: true });
    }
  });
}

/** 段階（行）を 1 つ足す */
export function addStage(ctx: FieldsContext, tableId: string): void {
  addTableRow(ctx.editor, tableId, "");
}

/** 段階の表に項目（列）を足す。値は最初の段階に入れる */
export function addStageColumn(ctx: FieldsContext, stages: Stages, name: string, value: string): void {
  const key = name.trim();
  if (!key || stages.headers.includes(key)) return;
  transact(ctx.editor, () => {
    if (!addTableColumn(ctx.editor, stages.tableId, key)) return;
    if (value.trim()) setTableCellAt(ctx.editor, stages.tableId, 0, stages.headers.length, value.trim());
  });
}

export function setStageCell(ctx: FieldsContext, tableId: string, row: number, col: number, value: string): void {
  setTableCellAt(ctx.editor, tableId, row, col, value.trim());
}

export function renameStageColumn(ctx: FieldsContext, tableId: string, col: number, name: string): void {
  if (name.trim()) renameTableColumn(ctx.editor, tableId, col, name.trim());
}

export function removeStage(ctx: FieldsContext, tableId: string, row: number): void {
  transact(ctx.editor, () => {
    removeTableRowAt(ctx.editor, tableId, row);
    removeIfEmpty(ctx.editor, tableId);
  });
}

/** 列の名前を直す（右端の見出し・名前の下の項目名）。同じ名前の列がある表は変えない */
export function renameColumn(ctx: FieldsContext, tableIds: string[], colIndex: number, name: string): void {
  const next = name.trim();
  if (!next) return;
  transact(ctx.editor, () => {
    for (const id of tableIds) {
      if (readTable(ctx.editor, id)?.headers.includes(next)) continue;
      renameTableColumn(ctx.editor, id, colIndex, next);
    }
  });
}
