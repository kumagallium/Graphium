// 文字だけのタブ区切り（装置の出力をテキストエディタで開いてコピーしたもの）の貼り付け
//
// 表計算ソフトのコピーは HTML の表を持つので BlockNote が表にする。文字だけのタブ区切りは
// 段落にまとまり、表のセルに貼ると全部が 1 つのセルに入る。ここでは
//   - 空の段落に貼る: 表にする
//   - 表のセルに貼る: そのセルを左上にして値を広げる（足りない行・列は足す）
// どちらにも当てはまらないときは何もせず、今までの貼り付けに任せる。
// 変更は 1 回の書き換えにするので、1 回の「元に戻す」で戻る。

import { TextSelection } from "prosemirror-state";
import { dropTrailingNewlines } from "../../lib/linear-scan";
import { GRAPHIUM_CLIPBOARD_MIME } from "../block-lifecycle/clipboard";
import { calcWrittenCells } from "../table-meta/calc-cells";
import { getTableProtection, isTableEditAllowed } from "../table-meta/column-protection";
import { readCellText, withCellText } from "../table-meta/table-cells";
import { DOC_TABLE_DEFAULT_MAX_ROWS } from "./target";
import { toTableBlock } from "./to-table-block";

/** 貼り付けの中身が「文字だけの表」なら格子にする。そうでなければ null */
export function parseTsvPaste(clipboard: {
  types?: readonly string[] | null;
  text?: string | null;
  html?: string | null;
}): string[][] | null {
  if (clipboard.html?.trim()) return null;
  // アプリ内・BlockNote のコピーは、それぞれの形で貼る
  if (clipboard.types?.some((type) => type === GRAPHIUM_CLIPBOARD_MIME || type === "blocknote/html")) return null;
  // 末尾の改行は後ろから読んで落とす（/\n+$/ は、末尾でない所に改行が長く並ぶと 2 乗の時間が掛かる）
  const lines = dropTrailingNewlines((clipboard.text ?? "").replace(/\r\n?/g, "\n")).split("\n");
  if (lines.length < 2) return null;
  const grid = lines.map((line) => line.split("\t"));
  const width = grid[0].length;
  if (width < 2 || grid.some((row) => row.length !== width)) return null;
  // 全部の行がタブで始まるのは、字下げした文章やコード
  if (grid.every((row) => row[0] === "")) return null;
  return grid.map((row) => row.map((value) => value.trim()));
}

type Cell = { row: number; col: number };

/** 選択の位置がある表のセル（複数のセルを選んでいるときは左上） */
function selectedCell(selection: any): Cell | null {
  if (selection.$anchorCell && selection.$headCell) {
    const at = ($cell: any): Cell => ({ row: $cell.index($cell.depth - 1), col: $cell.index($cell.depth) });
    const a = at(selection.$anchorCell);
    const b = at(selection.$headCell);
    return { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) };
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 2; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "tableCell" || name === "tableHeader") {
      return { row: $from.index(depth - 2), col: $from.index(depth - 1) };
    }
  }
  return null;
}

/** 書き換えたあと、左上のセルの終わりにカーソルを置く */
function placeCursorInCell(view: any, blockId: string, at: Cell): void {
  let pos = -1;
  view.state.doc.descendants((node: any, nodePos: number, parent: any) => {
    if (pos >= 0) return false;
    if (node.type.name !== "table" || parent?.attrs?.id !== blockId) return true;
    let offset = nodePos + 1;
    for (let r = 0; r < at.row; r++) offset += node.child(r).nodeSize;
    const row = node.child(at.row);
    offset += 1;
    for (let c = 0; c < at.col; c++) offset += row.child(c).nodeSize;
    pos = offset + row.child(at.col).nodeSize - 2;
    return false;
  });
  if (pos < 0) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos), -1)));
}

/** 表のセルを左上にして格子を書き込む。書き込めない表なら false */
function fillCells(editor: any, view: any, block: any, grid: string[][]): boolean {
  const content = block.content ?? {};
  const rows: any[] = content.rows ?? [];
  const at = selectedCell(view.state.selection);
  if (!at || rows.length === 0) return false;
  // 結合したセルがある表は、位置がずれるので任せる
  const merged = rows.some((row) =>
    (row.cells ?? []).some((c: any) => (c?.props?.colspan ?? 1) > 1 || (c?.props?.rowspan ?? 1) > 1),
  );
  if (merged) return false;

  const oldWidth = Math.max(...rows.map((row) => row.cells?.length ?? 0));
  const height = Math.max(rows.length, at.row + grid.length);
  const width = Math.max(oldWidth, at.col + grid[0].length);
  const textContent = (text: string) => (text ? [{ type: "text", text, styles: {} }] : []);
  const cellWith = (cell: any, text: string) => {
    if (!cell) return { type: "tableCell", content: textContent(text) };
    // 先頭列の行の同一性や色・配置は残して、文字だけ差し替える
    if (text) return withCellText(cell, text);
    return Array.isArray(cell) ? [] : { ...cell, content: [] };
  };
  const nextRows = Array.from({ length: height }, (_, r) => ({
    ...rows[r],
    cells: Array.from({ length: width }, (_, c) => {
      const old = rows[r]?.cells?.[c];
      const value = grid[r - at.row]?.[c - at.col];
      return value === undefined ? (old ?? { type: "tableCell", content: [] }) : cellWith(old, value);
    }),
  }));

  // 保護された列・計算が書くセルに掛かるときは書かない（途中まで書くこともしない）
  const protection = getTableProtection(editor, block.id);
  if (protection) {
    const headers: string[] = (rows[0].cells ?? []).map((c: any) => readCellText(c));
    const inColumns = (col: number) => col >= at.col && col < at.col + grid[0].length;
    if (headers.some((name, col) => inColumns(col) && protection.columns.has(name))) return false;
    if (
      calcWrittenCells(block, protection.calcWrites).some(
        ({ row, col }) => row >= at.row && row < at.row + grid.length && inColumns(col),
      )
    ) {
      return false;
    }
    const toGrid = (list: any[]) => list.map((row) => (row.cells ?? []).map((c: any) => readCellText(c)));
    if (!isTableEditAllowed(toGrid(rows), toGrid(nextRows), protection)) return false;
  }

  const columnWidths = content.columnWidths
    ? [...content.columnWidths, ...Array(Math.max(0, width - content.columnWidths.length)).fill(undefined)]
    : undefined;
  editor.updateBlock(block.id, {
    content: {
      ...content,
      type: "tableContent",
      ...(columnWidths ? { columnWidths } : {}),
      rows: nextRows,
    },
  });
  placeCursorInCell(view, block.id, at);
  return true;
}

/**
 * 貼り付けを表として扱う。扱ったら true（既定の貼り付けは止め済み）。
 * エディタの paste を capture で受けている所（ノート・サイドピーク）から呼ぶ
 */
export function handleTsvPaste(editor: any, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || !editor?.isEditable || data.files?.length) return false;
  // 計算・Python などの入力欄は、それぞれの入力欄の貼り付けに任せる
  const target = event.target as Node | null;
  const element = target instanceof Element ? target : target?.parentElement;
  if (element?.closest("input, textarea, select, .cm-editor, math-field")) return false;

  const grid = parseTsvPaste({
    types: data.types,
    text: data.getData("text/plain"),
    html: data.getData("text/html"),
  });
  // 行の多い表は、取り込みの流れ（データ表）に任せる
  if (!grid || grid.length - 1 > DOC_TABLE_DEFAULT_MAX_ROWS) return false;

  const view = editor._tiptapEditor?.view;
  const block = editor.getTextCursorPosition?.()?.block;
  if (!view || !block) return false;

  if (block.type === "table") {
    if (!fillCells(editor, view, block, grid)) return false;
  } else {
    const emptyLine =
      block.type === "paragraph" &&
      view.state.selection.empty &&
      Array.isArray(block.content) &&
      block.content.length === 0 &&
      !block.children?.length;
    if (!emptyLine) return false;
    const table = toTableBlock({ headers: grid[0], rows: grid.slice(1), headerLines: [], footerLines: [] });
    if (!table) return false;
    const inserted = editor.replaceBlocks([block], [table]).insertedBlocks?.[0];
    if (inserted) editor.setTextCursorPosition(inserted.id, "end");
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
}
