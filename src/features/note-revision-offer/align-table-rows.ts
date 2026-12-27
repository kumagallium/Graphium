// AI の改訂案の表の行に、元の表の行の識別子を付ける（純関数）。
//
// 案の表は Markdown から作るので、行の識別子を持たない。付けずに比べると、1 つのセルを直しただけの案でも
// 全部の行が「消して足した」に見え、どこが変わったのか分からない。先頭列の文字が同じ行を同じ行とみなす。
// まだ一度も開いていないノート（識別子が付く前）への案では、案を出した時点の表にも、いまの表から同じように付ける

import { extractTableCellText, tableRowIdentityOfCell, withRowIdentity } from "../../lib/table-row-identity";
import { collectTableBlocks } from "../table-meta/table-cells";

const rowsOf = (block: any): any[] => (Array.isArray(block?.content?.rows) ? block.content.rows : []);
const labelOf = (row: any): string => extractTableCellText(row?.cells?.[0]);

/** 先頭列の文字 → 行（見出し行と空の行は入れない。同じ文字が 2 行以上なら null） */
function rowsByLabel(rows: any[]): Map<string, any | null> {
  const out = new Map<string, any | null>();
  rows.slice(1).forEach((row) => {
    const label = labelOf(row);
    if (label) out.set(label, out.has(label) ? null : row);
  });
  return out;
}

function alignTable(from: any, to: any): any {
  const fromRows = rowsOf(from);
  const toRows = rowsOf(to);
  // 先頭列が別の列に変わった表では、文字が同じでも同じ行とは言えない
  if (fromRows.length === 0 || toRows.length === 0 || labelOf(fromRows[0]) !== labelOf(toRows[0])) return to;
  const source = rowsByLabel(fromRows);
  const target = rowsByLabel(toRows);
  const used = new Set(toRows.map((row) => tableRowIdentityOfCell(row?.cells?.[0])).filter(Boolean));
  const rows = toRows.map((row, i) => {
    if (i === 0 || tableRowIdentityOfCell(row?.cells?.[0])) return row;
    const label = labelOf(row);
    const hit = target.get(label) === row ? source.get(label) : null;
    const identity = hit && tableRowIdentityOfCell(hit.cells[0]);
    if (!identity || used.has(identity)) return row;
    used.add(identity);
    return { ...row, cells: [withRowIdentity(row.cells[0], identity), ...row.cells.slice(1)] };
  });
  return { ...to, content: { ...to.content, rows } };
}

/** to の表（同じ id の表が from にあるもの）の行に、from の識別子を付けた写しを返す */
export function alignTableRows(from: any[], to: any[]): any[] {
  const tables = collectTableBlocks(from);
  const visit = (blocks: any[]): any[] =>
    blocks.map((block) => {
      if (!block || typeof block !== "object") return block;
      const source = block.type === "table" ? tables.get(block.id) : undefined;
      const out = source ? alignTable(source, block) : block;
      return Array.isArray(out.children) && out.children.length > 0 ? { ...out, children: visit(out.children) } : out;
    });
  return visit(to);
}
