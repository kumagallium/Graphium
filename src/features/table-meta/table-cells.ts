// テーブルブロックのセル読み取り
//
// BlockNote のテーブルセルは、新しい `tableCell` 形式と旧 inline 配列形式の
// 両方がありうる（既存ノートには両方が混在する）。読み取りはこの 1 箇所に集める。

import { rowsTooUneven } from "../../lib/table-bounds";
import { TABLE_ROW_IDENTITY_STYLE, tableRowIdentityOfCell } from "../../lib/table-row-identity";
import { inlineContentToText } from "../markdown-export/inline-text";

/** セルの inline content（新旧どちらの形式でも）。セルでなければ空配列 */
function cellContent(cell: any): any[] {
  const content = Array.isArray(cell) ? cell : cell?.type === "tableCell" ? cell.content : null;
  return Array.isArray(content) ? content : [];
}

/**
 * セルの「値」のテキスト（text 要素だけ）。計算・並べ替え・数値の判定・列名の照合向け。
 * リンクや数式の中の文字は含まないので、利用者に中身を見せる・差分を取る用途には
 * readCellFullText を使う
 */
export function readCellText(cell: any): string {
  return cellContent(cell)
    .map((c: any) => (c?.type === "text" && typeof c.text === "string" ? c.text : ""))
    .join("")
    .trim();
}

/**
 * セルの「値」。上付きは ^ を付け（10^19）、下付きは文字のまま、リンクは中の文字、
 * 数式は $…$。計算・並べ替え・作図・データ表への変換向け（text だけを読むと
 * 10 の 19 乗が 1019 になる）。列名の照合には readCellText を使う
 */
export function readCellValueText(cell: any): string {
  let text = "";
  // 途中で別の書式が挟まって分かれた上付きに、^ を 2 回付けない
  let inSuper = false;
  const visit = (list: any[]) => {
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (item.type === "text" && typeof item.text === "string") {
        const isSuper = Boolean(item.styles?.superscript) && item.text.trim() !== "";
        if (isSuper && !inSuper) text += "^";
        inSuper = isSuper;
        text += item.text;
      } else if (item.type === "inlineMath") {
        inSuper = false;
        text += inlineContentToText([item]);
      } else if (Array.isArray(item.content)) {
        visit(item.content);
      }
    }
  };
  visit(cellContent(cell));
  return text.trim();
}

/**
 * セルに見えている文字すべて（リンクの中の文字と数式も含む）。表示と差分向け。
 * 中身があるのに空欄に見えるのを防ぐ
 */
export function readCellFullText(cell: any): string {
  return inlineContentToText(cellContent(cell)).trim();
}

export type CellLink = { text: string; href: string };

/**
 * セルの中のリンク（出てくる順）。行き先は文字に現れないので、差分の表示と
 * 「同じかどうか」の判定ではこれも合わせて見る
 */
export function readCellLinks(cell: any): CellLink[] {
  const links: CellLink[] = [];
  const visit = (list: any[]) => {
    for (const item of list) {
      if (item?.type === "link" && typeof item.href === "string") {
        links.push({ text: inlineContentToText(item.content), href: item.href });
      }
      if (Array.isArray(item?.content)) visit(item.content);
    }
  };
  visit(cellContent(cell));
  return links;
}

export type CellImage = { fileId: string; name: string };

/**
 * セルの中の画像（inlineImage。出てくる順）。文字には現れないので、差分の表示と
 * 「同じかどうか」の判定ではこれも合わせて見る
 */
export function readCellImages(cell: any): CellImage[] {
  return cellContent(cell)
    .filter((item: any) => item?.type === "inlineImage")
    .map((item: any) => ({
      fileId: String(item.props?.fileId ?? ""),
      name: String(item.props?.name ?? ""),
    }));
}

/**
 * テーブルブロックの先頭列の名前（ヘッダ行の 1 列目）。
 * ヘッダが空のテーブルもあるため、取れなければ空文字を返す。
 */
export function readFirstColumnName(block: any): string {
  if (block?.type !== "table") return "";
  const headerCells = (block.content?.rows ?? [])[0]?.cells ?? [];
  return readCellText(headerCells[0]);
}

/** blocks を再帰的に走査して table ブロックを blockId → block で集める */
export function collectTableBlocks(blocks: any[]): Map<string, any> {
  const found = new Map<string, any>();
  const visit = (list: any[]) => {
    for (const b of list ?? []) {
      if (b?.type === "table" && typeof b.id === "string") found.set(b.id, b);
      if (Array.isArray(b?.children)) visit(b.children);
    }
  };
  visit(blocks ?? []);
  return found;
}

/**
 * テーブルブロックの中身を「ヘッダ + データ行」の文字列二次元配列として読む。
 * 拡大表示（モーダル）と改訂案の差分用のスナップショット。文字はリンクと数式の中も含む。
 *
 * 列数はヘッダ行とデータ行の最大に揃える — 見出しに合わせて切り詰めると、
 * 見出しより列が多い行の値が黙って消える（データ取り込みで踏んだ罠と同じ）。
 * 埋めると空のセルだらけになる表だけは、行ごとの長さのまま返す（lib/table-bounds.ts）。
 */
export function readTableData(block: any): { header: string[]; rows: string[][] } | null {
  if (block?.type !== "table") return null;
  const rawRows: any[] = block.content?.rows ?? [];
  if (rawRows.length === 0) return null;
  const cellRows = rawRows.map((r) => (r?.cells ?? []).map((c: any) => readCellFullText(c)));
  if (rowsTooUneven(rawRows)) return { header: cellRows[0], rows: cellRows.slice(1) };
  // 行が非常に多いと引数への展開が例外になるので、1 行ずつ比べる
  let colCount = 1;
  for (const r of cellRows) colCount = Math.max(colCount, r.length);
  const pad = (r: string[]) =>
    r.length >= colCount ? r : [...r, ...Array(colCount - r.length).fill("")];
  const [header, ...rows] = cellRows.map(pad);
  return { header, rows };
}

/**
 * セルの中身を 1 つのテキストに差し替える。`tableCell` 形式なら props（背景色・
 * 結合・配置）を残したまま content だけ入れ替える。旧 inline 配列形式は配列で返す。
 *
 * セルを `[{type:"text", ...}]` で丸ごと置き換えると、その形式の違いのぶん
 * セルに付いていた色・配置が黙って落ちる。書き換えはこの 1 箇所に集める。
 *
 * 先頭列のセルには行の同一性（tableRowIdentity）が付いている。書き換えで落とすと
 * 次の保存でその行が別の Entity として採番し直され、行に紐づくもの（他ノートからの
 * 行の参照・行ごとの @リンク）が外れる。元のセルに付いていれば新しい文字へ引き継ぐ
 */
export function withCellText(
  cell: any,
  text: string,
  styles: Record<string, unknown> = {}
): any {
  const identity = text ? tableRowIdentityOfCell(cell) : undefined;
  const content = [
    { type: "text", text, styles: identity ? { ...styles, [TABLE_ROW_IDENTITY_STYLE]: identity } : styles },
  ];
  if (cell && !Array.isArray(cell) && cell.type === "tableCell") {
    return { ...cell, content };
  }
  return content;
}

/** 行の identity を外した（または付け替えた）inline content の写し */
function withInlineIdentity(list: any[], identity: string | undefined): any[] {
  return list.map((item) => {
    if (!item || typeof item !== "object") return item;
    const next = { ...item };
    if (Array.isArray(item.content)) next.content = withInlineIdentity(item.content, identity);
    if (item.type === "text" || item.styles) {
      const styles = { ...(item.styles ?? {}) };
      delete styles[TABLE_ROW_IDENTITY_STYLE];
      if (identity && item.type === "text") styles[TABLE_ROW_IDENTITY_STYLE] = identity;
      next.styles = styles;
    }
    return next;
  });
}

/**
 * セルの中身を、別のセルの中身（リンクと数式を含む）で差し替える。改訂案の取り込み向け。
 * 表示用の文字を withCellText で書くと、リンクの行き先が落ち、数式がただの文字になるため。
 * セルの props（色・配置・結合）と行の identity は元のセルのものを保つ
 */
export function withCellContentFrom(cell: any, source: any): any {
  const identity = tableRowIdentityOfCell(cell);
  const content = withInlineIdentity(structuredClone(cellContent(source)), identity);
  // identity は文字にしか載らない。数式だけの中身には空白を 1 つ足して載せる（値の読み取りは前後の空白を落とす）
  if (identity && content.length > 0 && !tableRowIdentityOfCell(content)) {
    content.push({ type: "text", text: " ", styles: { [TABLE_ROW_IDENTITY_STYLE]: identity } });
  }
  if (Array.isArray(cell)) return content;
  if (cell?.type === "tableCell") return { ...cell, content };
  return { type: "tableCell", props: {}, content };
}

/**
 * ヘッダ行のテキストで列の位置を引く。列のふるまい（tableMeta.columns）は
 * 列名で持っているため、位置に直すのはここを通す。
 * 見つからなければ 0 — インデックステーブルは先頭列を行の名前に使う。
 */
export function findColumnIndexByName(block: any, columnName: string | undefined): number {
  if (!columnName) return 0;
  const cells = (block?.content?.rows ?? [])[0]?.cells;
  // 他人のノートの表は cells が配列とは限らない（配列でなければ見出し行が無いものとして扱う）
  const headerCells: any[] = Array.isArray(cells) ? cells : [];
  const idx = headerCells.findIndex((c: any) => readCellText(c) === columnName);
  return idx >= 0 ? idx : 0;
}

/**
 * 表の 1 セルを 1 つのテキストに書き換えて editor に反映する。セルは withCellText を通す。
 *
 * 渡す content は、いまの content の rows だけを差し替えたもの。列幅（columnWidths）と
 * 見出しの行・列（headerRows / headerCols）も content に入っていて、rows だけで渡すと
 * BlockNote は無いものとして表を作り直す（広げた列幅が既定に戻り、見出し行が解ける）。
 *
 * @param rowIndex content.rows の位置（見出し行が 0）
 * @returns 書き換えたら true。表・行・セルが無ければ何もせず false
 */
export function writeCellText(
  editor: any,
  blockId: string,
  rowIndex: number,
  colIndex: number,
  text: string,
  styles: Record<string, unknown> = {}
): boolean {
  const block = editor?.getBlock?.(blockId);
  if (block?.type !== "table") return false;
  const content = block.content ?? {};
  const rows: any[] = content.rows ?? [];
  const cells: any[] | undefined = rows[rowIndex]?.cells;
  if (!cells || colIndex < 0 || colIndex >= cells.length) return false;
  const nextRows = rows.map((row, i) =>
    i === rowIndex
      ? { ...row, cells: cells.map((c, ci) => (ci === colIndex ? withCellText(c, text, styles) : c)) }
      : row
  );
  editor.updateBlock(blockId, { content: { ...content, type: "tableContent", rows: nextRows } });
  return true;
}
