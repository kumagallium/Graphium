// 数値の列の割り出し（右寄せ用）
//
// 論文の表では、数値の列は右に寄せて桁をそろえる。画面・印刷・Word が同じ列を寄せるよう、
// 判定をここに 1 本化する。見た目だけの扱いで、セルの配置（textAlignment）は書き換えない。
//
// 並べ替えの判定（sort-table.ts の isNumericColumn）より厳しくする。あちらは「過半が数」で、
// 「2026-12-21」や「3 回目に混ぜる」も先頭の数だけを読む。並べ替えなら害は小さいが、
// 日付や文を右に寄せると読みにくくなる。

import { normalizeNumericText } from "../../blocks/chart/chart-data";
import { readCellText } from "./table-cells";

/** 数 ＋ 任意の誤差・10 の累乗・単位。単位は空白を含まない 1 語（ひらがなを含む語は文とみなす） */
const NUMERIC_CELL = new RegExp(
  "^[<>≤≥~≈±]?\\s*[+-]?(\\d+(\\.\\d*)?|\\.\\d+)" + // 数
    "(\\(\\d+\\))?" + // 1.234(5)
    "([eE][+-]?\\d+)?" +
    "(\\s*(±|\\+/-)\\s*\\d+(\\.\\d+)?)?" + // 1.2 ± 0.1
    "(\\s*[×x]\\s*10\\^?[+-]?[\\d⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+)?" + // 1.2 × 10^5
    "(\\s*(?!(?:st|nd|rd|th)$)[\\p{L}%‰°℃µμΩ$€¥(][^\\s\\p{Script=Hiragana}]{0,11})?$",
  "u",
);

/** 値が無いことを示す書き方。列の判定の邪魔をしない */
const NO_VALUE = /^([-–—―]+|n\/?a|n\.a\.|nd|n\.d\.)$/i;

/** 右寄せにするのに要る、数のセルの数。1 つだけでは桁を見比べる相手がいない */
const MIN_NUMERIC_CELLS = 2;

export function isNumericCell(text: string): boolean {
  return NUMERIC_CELL.test(normalizeNumericText(text));
}

/** 数値の列の位置（0 始まり）。grid の 0 行目は見出し。空と「値なし」以外がすべて数のセルの列だけ */
export function numericColumnsOfGrid(grid: string[][]): number[] {
  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
  const out: number[] = [];
  for (let c = 0; c < width; c++) {
    let numeric = 0;
    let ok = true;
    for (let r = 1; r < grid.length; r++) {
      const text = (grid[r][c] ?? "").trim();
      if (text === "" || NO_VALUE.test(text)) continue;
      if (!isNumericCell(text)) {
        ok = false;
        break;
      }
      numeric++;
    }
    if (ok && numeric >= MIN_NUMERIC_CELLS) out.push(c);
  }
  return out;
}

const EMPTY: number[] = [];
const cache = new WeakMap<object, number[]>();

/**
 * table ブロックの content から数値の列を割り出す。結合したセルのある表は、
 * セルの並びと列がずれるので寄せない（空を返す）。編集のたびに呼ばれるので content ごとに覚える
 */
export function numericColumnsOfContent(content: any): number[] {
  if (!content || typeof content !== "object" || !Array.isArray(content.rows)) return EMPTY;
  const hit = cache.get(content);
  if (hit) return hit;
  const rows: any[][] = content.rows.map((row: any) => (Array.isArray(row?.cells) ? row.cells : []));
  const merged = rows.some((cells) =>
    cells.some((cell) => Number(cell?.props?.colspan) > 1 || Number(cell?.props?.rowspan) > 1),
  );
  const out = merged ? EMPTY : numericColumnsOfGrid(rows.map((cells) => cells.map(readCellText)));
  cache.set(content, out);
  return out;
}

/** 印刷の複製の表の、数値の列のセルを右に寄せる。利用者が配置を選んだセル（data-text-alignment）は変えない */
export function alignNumericColumnsInDom(table: HTMLTableElement): void {
  const rows = [...table.rows];
  if (rows.some((tr) => [...tr.cells].some((c) => c.colSpan > 1 || c.rowSpan > 1))) return;
  const cols = numericColumnsOfGrid(rows.map((tr) => [...tr.cells].map((c) => c.textContent ?? "")));
  for (const tr of rows) {
    for (const c of cols) {
      const cell = tr.cells[c];
      if (cell && !cell.hasAttribute("data-text-alignment")) cell.style.textAlign = "right";
    }
  }
}
