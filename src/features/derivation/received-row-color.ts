// ほかのノートから受け取った行の色（青 = 元とつながる / 赤 = 元が見つからない）を外す。
//
// 写しやテンプレートは受け取りの線を持たないので、色だけが残るとリンクに見えるうえ、
// ステップの欄が表全体を対象外にする。外すのは落とす線が指す行の名前の色だけで、
// それ以外の色（利用者が自分で付けたもの）は変えない。

import type { BlockLink } from "../block-link/link-types";
import { tableRowIdentityOfCell } from "../../lib/table-row-identity";

const RECEIVED_COLORS = new Set(["blue", "red"]);

function plainContent(content: any[]): any[] {
  return content.map((c) => {
    if (c?.type === "link" && Array.isArray(c.content)) return { ...c, content: plainContent(c.content) };
    if (!RECEIVED_COLORS.has(c?.styles?.textColor)) return c;
    const { textColor: _textColor, ...styles } = c.styles;
    return { ...c, styles };
  });
}

/**
 * @param droppedLinks 写しに持っていかない線
 * @returns 色を外した本文（元は変えない）
 */
export function clearReceivedRowColors(blocks: any[], droppedLinks: readonly BlockLink[] | undefined): any[] {
  const rows = new Set(
    (droppedLinks ?? []).flatMap((l) =>
      l.type === "informed_by" && l.targetNoteId && l.sourceEntityId ? [l.sourceEntityId] : [],
    ),
  );
  if (rows.size === 0) return blocks;
  const clearRow = (row: any) => {
    const cell = row?.cells?.[0];
    const identity = cell ? tableRowIdentityOfCell(cell) : undefined;
    const content = Array.isArray(cell) ? cell : cell?.content;
    if (!identity || !rows.has(identity) || !Array.isArray(content)) return row;
    const next = plainContent(content);
    return { ...row, cells: [Array.isArray(cell) ? next : { ...cell, content: next }, ...row.cells.slice(1)] };
  };
  const walk = (list: any[]): any[] =>
    list.map((block) => {
      const table = block?.type === "table" && Array.isArray(block.content?.rows);
      return {
        ...block,
        ...(table ? { content: { ...block.content, rows: block.content.rows.map(clearRow) } } : {}),
        ...(Array.isArray(block?.children) ? { children: walk(block.children) } : {}),
      };
    });
  return walk(blocks);
}
