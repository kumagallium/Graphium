// 表の端の Tab / Enter で行を足す・表から出る
//
// BlockNote の TableExtension は、次のセルが無くても Tab / Enter を「処理済み」にする。
// そのまま打ち続けると、値が最後のセル 1 つにつながってしまう。ここで先に受ける:
//   - 最後のセルで Tab            → 下に行を 1 つ足し、その左端へ
//   - 最後の行のセルで Enter      → 行を足して同じ列へ。ただし最後の行が全部空なら
//                                   行を足さず、表の次のブロックへ（無ければ段落を作る）
// それ以外（途中のセル・Shift 付き・変換中・候補メニュー）は今までどおり。
// 行の足し方は表の「＋」と同じ（addRowsOrColumns → updateBlock）。
//
// 利用者が書けない列（日時が自動で入る列・保護した列・計算が書く列）は、移る先にしない
// （日時とつながったり、打った字が消えたりする）。「最後の行が全部空」の判定でも数えない。
// 書ける列が 1 つも無い表では何もせず、既定の動きに任せる。

import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import { createExtension } from "@blocknote/core";
import { SuggestionMenu, TableHandlesExtension } from "@blocknote/core/extensions";
import { calcWrittenCells } from "../features/table-meta/calc-cells";
import { getTableProtection, type TableProtection } from "../features/table-meta/column-protection";
import { ownGet } from "../lib/own-table";

const pluginKey = new PluginKey("tableEndKeys");

type CellRect = { row: number; col: number; rowspan: number; colspan: number; node: any };

/** 表の各セルが格子のどこを占めるか（結合セルを考慮） */
function cellRects(table: any): CellRect[] {
  const taken = new Set<string>();
  const rects: CellRect[] = [];
  table.forEach((rowNode: any, _offset: number, row: number) => {
    let col = 0;
    rowNode.forEach((node: any) => {
      while (taken.has(`${row}:${col}`)) col++;
      const rowspan: number = node.attrs.rowspan ?? 1;
      const colspan: number = node.attrs.colspan ?? 1;
      for (let r = row; r < row + rowspan; r++) {
        for (let c = col; c < col + colspan; c++) taken.add(`${r}:${c}`);
      }
      rects.push({ row, col, rowspan, colspan, node });
      col += colspan;
    });
  });
  return rects;
}

/** 文字も、画像などの中身も無いセル（改行だけは空とみなす） */
function isEmptyCell(cell: any): boolean {
  let hasContent = false;
  cell.descendants((node: any) => {
    if (node.isText ? node.text.trim() !== "" : node.isLeaf && node.type.name !== "hardBreak") {
      hasContent = true;
    }
    return !hasContent;
  });
  return !hasContent;
}

/** 利用者が行を足しても書けない列の位置（見出しの名前で引く） */
function lockedColumns(rects: CellRect[], rules: TableProtection | undefined): Set<number> {
  const names = new Set([
    ...(rules?.autoColumns ?? []),
    ...(rules?.columns ?? []),
    ...(rules?.calcColumns ?? []),
  ]);
  const locked = new Set<number>();
  for (const r of rects) {
    if (r.row !== 0 || !names.has(r.node.textContent.trim())) continue;
    for (let c = r.col; c < r.col + r.colspan; c++) locked.add(c);
  }
  // 日時の列の見出しが消えている間も、日時は入り続ける。どの列とみなすかは自動記入と同じ
  // （空の見出しが 1 つだけならその列、それ以外は先頭列。log-table/auto-timestamp.ts）
  const headers = rects.filter((r) => r.row === 0);
  const auto = [...(rules?.autoColumns ?? [])];
  if (auto.length > 0 && !headers.some((r) => auto.includes(r.node.textContent.trim()))) {
    const blank = headers.filter((r) => r.node.textContent.trim() === "");
    locked.add(blank.length === 1 ? blank[0].col : 0);
  }
  return locked;
}

/**
 * 「最後の行が空か」で数えないセル: 日時・保護の列のセルと、計算が実際に書いたセル。
 * 計算の列に人が入れた値（基準の行など）は数える
 */
function uncountedCells(
  table: any,
  rects: CellRect[],
  blockId: string,
  rules: TableProtection | undefined,
): Set<any> {
  const skip = new Set<any>();
  const columnRules = rules && { ...rules, calcColumns: new Set<string>() };
  const locked = lockedColumns(rects, columnRules);
  for (const r of rects) if (locked.has(r.col)) skip.add(r.node);
  if (rules && rules.calcWrites.length > 0) {
    const rows: any[] = [];
    table.forEach((row: any) => {
      const cells: any[] = [];
      row.forEach((cell: any) =>
        cells.push({ type: "tableCell", content: [{ type: "text", text: cell.textContent }] }),
      );
      rows.push({ cells });
    });
    for (const { row, col } of calcWrittenCells({ id: blockId, content: { rows } }, rules.calcWrites)) {
      skip.add(table.child(row).child(col));
    }
  }
  return skip;
}

export type TableEndAction =
  | { kind: "add-row"; blockId: string; column: number }
  | { kind: "leave"; blockId: string };

/** 押されたキーが表の端で何をすべきか。何もしない（既定に任せる）なら null */
export function tableEndActionFor(
  state: EditorState,
  key: "Tab" | "Enter",
  rulesOf: (blockId: string) => TableProtection | undefined = () => undefined,
): TableEndAction | null {
  const { $from, $to } = state.selection;
  if (!(state.selection instanceof TextSelection)) return null; // セルをまたぐ選択は既定に任せる
  let depth = $from.depth;
  while (depth > 0 && !["cell", "header_cell"].includes($from.node(depth).type.spec.tableRole ?? "")) {
    depth--;
  }
  if (depth < 3 || $to.pos > $from.end(depth)) return null;
  const cell = $from.node(depth);
  const table = $from.node(depth - 2);
  const blockId: unknown = $from.node(depth - 3).attrs?.id;
  if (typeof blockId !== "string") return null;

  // Tab は次のセルが無い（最後の行の最後のセル）ときだけ
  if (key === "Tab" && table.lastChild?.lastChild !== cell) return null;

  const rects = cellRects(table);
  const current = rects.find((r) => r.node === cell);
  const height = table.childCount;
  if (!current) return null;
  if (key === "Enter" && current.row + current.rowspan < height) return null;

  const rules = rulesOf(blockId);
  const locked = lockedColumns(rects, rules);
  const width = Math.max(...rects.map((r) => r.col + r.colspan));
  let first = 0;
  while (first < width && locked.has(first)) first++;
  if (first === width) return null; // 書ける列が 1 つも無い

  if (key === "Tab") return { kind: "add-row", blockId, column: first };

  const skip = uncountedCells(table, rects, blockId, rules);
  const lastRowEmpty = rects
    .filter((r) => r.row + r.rowspan >= height && !skip.has(r.node))
    .every((r) => isEmptyCell(r.node));
  return lastRowEmpty
    ? { kind: "leave", blockId }
    : { kind: "add-row", blockId, column: locked.has(current.col) ? first : current.col };
}

/** ブロック blockId の表の、最後の行の column 番目のセル内の先頭位置 */
function lastRowCellStart(doc: any, blockId: string, column: number): number | null {
  let found: number | null = null;
  doc.descendants((node: any, pos: number) => {
    if (found !== null) return false;
    if (node.attrs?.id !== blockId || node.firstChild?.type.name !== "table") return true;
    const table = node.firstChild;
    // block → table → 最後の行
    let cellPos = pos + 1 + 1 + table.content.size - table.lastChild.nodeSize + 1;
    const cells = table.lastChild;
    for (let i = 0; i < Math.min(column, cells.childCount - 1); i++) cellPos += cells.child(i).nodeSize;
    found = cellPos + 2; // セル → 中の段落
    return false;
  });
  return found;
}

/** 表に 1 行足してそのセルへ移る。行の追加と移動は 1 回の ⌘Z で戻る */
function addRowAndMove(editor: any, blockId: string, column: number): boolean {
  const block = editor.getBlock(blockId);
  const handles = editor.getExtension(TableHandlesExtension);
  if (!block || block.type !== "table" || !handles) return false;
  // 新しい行は結合を持たないので、格子の列番号がそのままセルの番号になる
  editor.transact((tr: any) => {
    editor.updateBlock(block, {
      type: "table",
      content: { ...block.content, rows: handles.addRowsOrColumns(block, "rows", 1) },
    });
    const pos = lastRowCellStart(tr.doc, blockId, column);
    if (pos !== null) tr.setSelection(TextSelection.create(tr.doc, pos)).scrollIntoView();
  });
  return true;
}

/**
 * 表の次のブロック（入れ子なら次の兄弟）へ移る。文字を打てないブロック（画像・区切り線・
 * 数式・段組みなど）や別の表（見出しのセルに入ってしまう）、次が無いときは、表の直後に空の段落を作る。打てないブロックへ移ると
 * ブロックごと選ばれて、続く Backspace で消えるため
 */
function leaveTable(editor: any, blockId: string): boolean {
  editor.setTextCursorPosition(blockId, "end");
  const following = editor.getTextCursorPosition().nextBlock;
  const content = following && ownGet<any>(editor.schema.blockSchema, following.type)?.content;
  const target =
    content === "inline"
      ? following
      : editor.insertBlocks([{ type: "paragraph" }], blockId, "after")[0];
  editor.setTextCursorPosition(target.id, "start");
  return true;
}

const tiptapExt = TiptapExtension.create({
  name: "tableEndKeys",
  // BlockNote の表の keymap より先に受ける。IME の確定 Enter は imeConfirmEnterGuard（300）が先に消費する
  priority: 200,
  addProseMirrorPlugins() {
    const editor = (this.options as { editor: any }).editor;
    return [
      new Plugin({
        key: pluginKey,
        props: {
          handleKeyDown: (view, event) => {
            if (event.key !== "Tab" && event.key !== "Enter") return false;
            if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
            if (event.isComposing || event.keyCode === 229) return false;
            if (!view.editable || editor.getExtension(SuggestionMenu)?.shown()) return false;
            const action = tableEndActionFor(view.state, event.key, (blockId) =>
              getTableProtection(editor, blockId),
            );
            if (!action) return false;
            return action.kind === "leave"
              ? leaveTable(editor, action.blockId)
              : addRowAndMove(editor, action.blockId, action.column);
          },
        },
      }),
    ];
  },
});

export const tableEndKeysExtension = createExtension(({ editor }) => ({
  key: "tableEndKeys",
  tiptapExtensions: [tiptapExt.configure({ editor })],
}));
