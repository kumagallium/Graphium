// ブロックの基本の形を整える（どの版にも共通）
//
// ノートの本文は、エディタを通らない読み手（索引・検索・来歴・書き出し・AI に渡す本文・MCP）も読む。
// 文字列のはずの欄にオブジェクト、配列のはずの欄に数、といった値が 1 つあると、その読み手が例外を投げる。
// ここでは保存形に共通の決まりだけを直す。ブロックの種類ごとの欄の意味は見ない
// （種類ごとの整えは、エディタに入れる前の関所 sanitizeBlocksForLoad が行う）。
//
// - 決まりに合っているものは何も変えない（同じ参照のまま）
// - 直すのは「知っている欄に、型の違う値が入っているとき」だけ。知らない欄・知らない種類は残す
//   （新しい版が足した欄を、古い版が読み込みで消さないため）
// - 値が undefined の欄は、欄が無いのと同じに扱って触らない（保存前のメモリ上の文書も通るため。
//   保存すると消える）

import { isPlainObject } from "./shape";

type Rec = Record<string, unknown>;

/** props に保存される値（文字列・数・真偽だけ。undefined は欄が無いのと同じ） */
const isPropValue = (v: unknown): boolean =>
  v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/** 文字の欄に入っていた文字列でない値。数・真偽は文字にし、それ以外は空にする */
const asText = (v: unknown): string => (typeof v === "number" || typeof v === "boolean" ? String(v) : "");

const textNode = (text: string): Rec => ({ type: "text", text, styles: {} });

/** props: オブジェクトでなければ空に。値は文字列・数・真偽だけを残す */
function repairProps(holder: Rec): void {
  const props = holder.props;
  if (props === undefined) return;
  if (!isPlainObject(props)) {
    holder.props = {};
    return;
  }
  for (const key of Object.keys(props)) {
    if (!isPropValue(props[key])) delete props[key];
  }
}

/** styles: オブジェクトでなければ空に。値は真偽と文字列だけを残す */
function repairStyles(item: Rec): void {
  const styles = item.styles;
  if (styles === undefined) return;
  if (!isPlainObject(styles)) {
    item.styles = {};
    return;
  }
  for (const key of Object.keys(styles)) {
    const v = styles[key];
    if (v !== undefined && typeof v !== "boolean" && typeof v !== "string") delete styles[key];
  }
}

/** 文字の並びを持つ欄（本文・リンクの中身・セル）。文字列 1 つの形は、同じ意味の並びにする */
function repairInlineField(holder: Rec, key: string): void {
  const value = holder[key];
  if (Array.isArray(value)) {
    const next = repairInlineList(value);
    if (next !== value) holder[key] = next;
  } else if (typeof value === "string") {
    holder[key] = [textNode(value)];
  } else {
    holder[key] = [];
  }
}

function repairInlineItem(item: Rec): void {
  if ("text" in item && typeof item.text !== "string") item.text = asText(item.text);
  if (item.href !== undefined && typeof item.href !== "string") item.href = "";
  repairStyles(item);
  repairProps(item);
  if (item.content !== undefined) repairInlineField(item, "content");
}

/** 文字の並び。変えるものが無ければ同じ配列を返す */
export function repairInlineList(list: unknown[]): unknown[] {
  let out: unknown[] | null = null;
  for (let i = 0; i < list.length; i++) {
    let item = list[i];
    if (typeof item === "string") {
      // 文字列だけの要素は、同じ文字の要素にする
      out ??= list.slice(0, i);
      item = textNode(item);
    } else if (!isPlainObject(item)) {
      out ??= list.slice(0, i);
      continue;
    } else if (typeof item.type !== "string") {
      // 種類が読めない要素: 文字を持っていれば文字として残し、無ければ落とす
      if (typeof item.text !== "string") {
        out ??= list.slice(0, i);
        continue;
      }
      item.type = "text";
    }
    repairInlineItem(item as Rec);
    out?.push(item);
  }
  return out ?? list;
}

/** 表のセル。古い形（文字の並び）・文字列 1 つ・tableCell の 3 つの形がある */
function repairCell(cell: unknown): unknown {
  if (Array.isArray(cell)) return repairInlineList(cell);
  if (typeof cell === "string") return [textNode(cell)];
  // 位置をずらさないよう、読めないセルは空のセルにする
  if (!isPlainObject(cell)) return [];
  repairInlineField(cell, "content");
  repairProps(cell);
  return cell;
}

function repairTableContent(content: Rec): void {
  const rows = content.rows;
  if (!Array.isArray(rows)) {
    content.rows = [];
  } else {
    let out: unknown[] | null = null;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!isPlainObject(row)) {
        out ??= rows.slice(0, i);
        continue;
      }
      const cells = row.cells;
      if (!Array.isArray(cells)) row.cells = [];
      else {
        for (let c = 0; c < cells.length; c++) {
          const next = repairCell(cells[c]);
          if (next !== cells[c]) cells[c] = next;
        }
      }
      out?.push(row);
    }
    if (out) content.rows = out;
  }
  const widths = content.columnWidths;
  if (widths !== undefined) {
    if (!Array.isArray(widths)) delete content.columnWidths;
    else {
      for (let i = 0; i < widths.length; i++) {
        // 幅の無い列は、保存形では null、メモリ上では undefined
        if (widths[i] != null && typeof widths[i] !== "number") widths[i] = null;
      }
    }
  }
  for (const key of ["headerRows", "headerCols"]) {
    if (content[key] !== undefined && typeof content[key] !== "number") delete content[key];
  }
}

function repairBlock(block: Rec): void {
  if (block.id !== undefined && typeof block.id !== "string") block.id = "";
  if (typeof block.type !== "string") block.type = "";
  repairProps(block);

  const content = block.content;
  if (content !== undefined) {
    if (Array.isArray(content)) {
      const next = repairInlineList(content);
      if (next !== content) block.content = next;
    } else if (typeof content === "string") {
      block.content = [textNode(content)];
    } else if (isPlainObject(content)) {
      // 表の中身だけを直す。ほかの形のオブジェクトは知らない形として残す
      if (block.type === "table" || content.type === "tableContent") repairTableContent(content);
    } else {
      delete block.content;
    }
  }

  const children = block.children;
  if (children !== undefined) {
    if (!Array.isArray(children)) block.children = [];
    else {
      const next = repairBlockList(children);
      if (next !== children) block.children = next;
    }
  }
}

/**
 * ブロックの並びを整える（子も同じ）。オブジェクトでない要素は落とす。
 * 変えるものが無ければ同じ配列を返す。中のブロックはその場で直す
 */
export function repairBlockList(blocks: unknown[]): unknown[] {
  let out: unknown[] | null = null;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!isPlainObject(block)) {
      out ??= blocks.slice(0, i);
      continue;
    }
    repairBlock(block);
    out?.push(block);
  }
  return out ?? blocks;
}
