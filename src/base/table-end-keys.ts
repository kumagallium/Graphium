// 表の端の Tab / Enter で行を足す・表から出る
//
// BlockNote の TableExtension は、次のセルが無くても Tab / Enter を「処理済み」にする。
// そのまま打ち続けると、値が最後のセル 1 つにつながってしまう。ここで先に受ける:
//   - 最後のセルで Tab            → 下に行を 1 つ足し、その左端へ
//   - 最後の行のセルで Enter      → 行を足して同じ列へ。ただし最後の行が全部空なら
//                                   行を足さず、表の次のブロックへ（無ければ段落を作る）
// それ以外（途中のセル・Shift 付き・変換中・候補メニュー）は今までどおり。
// 行の足し方は表の「＋」と同じ（addRowsOrColumns → updateBlock）。

import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import { createExtension } from "@blocknote/core";
import { SuggestionMenu, TableHandlesExtension } from "@blocknote/core/extensions";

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

export type TableEndAction =
  | { kind: "add-row"; blockId: string; column: number }
  | { kind: "leave"; blockId: string };

/** 押されたキーが表の端で何をすべきか。何もしない（既定に任せる）なら null */
export function tableEndActionFor(state: EditorState, key: "Tab" | "Enter"): TableEndAction | null {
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

  if (key === "Tab") {
    // 次のセルが無い ＝ 最後の行の最後のセル
    const isLast = table.lastChild?.lastChild === cell;
    return isLast ? { kind: "add-row", blockId, column: 0 } : null;
  }

  const rects = cellRects(table);
  const current = rects.find((r) => r.node === cell);
  const height = table.childCount;
  if (!current || current.row + current.rowspan < height) return null;
  const lastRowEmpty = rects
    .filter((r) => r.row + r.rowspan >= height)
    .every((r) => isEmptyCell(r.node));
  return lastRowEmpty
    ? { kind: "leave", blockId }
    : { kind: "add-row", blockId, column: current.col };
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

/** 表の次のブロックへ移る。無ければ空の段落を作る */
function leaveTable(editor: any, blockId: string): boolean {
  editor.setTextCursorPosition(blockId, "end");
  const next =
    editor.getTextCursorPosition().nextBlock ??
    editor.insertBlocks([{ type: "paragraph" }], blockId, "after")[0];
  editor.setTextCursorPosition(next.id, "start");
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
            const action = tableEndActionFor(view.state, event.key);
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
