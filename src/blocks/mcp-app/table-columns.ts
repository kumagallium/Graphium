// 同じノートの表の列を、道具の入力欄（配列）に入れる値として取り出す（純ロジック）
//
// 読む表は 2 種類:
//   - BlockNote の table ブロック（readTableData。1 行目を見出しとして読む）
//   - データ表ブロック（dataTable。素材の本文が読めていれば peekDataTableFromBlock、まだなら load で読む）
// 子ブロック・カラムの中も辿る。

import { defaultCaption } from "../../features/data-import/to-table-block";
import { readTableData, type TableData } from "../chart/chart-data";
import { loadDataTable, peekDataTableFromBlock } from "../data-table/data";
import { parseDataTableSource } from "../data-table/source";
import { parseStrictNumber } from "./input-form";

export type NoteTable = {
  /** ブロックの id */
  id: string;
  kind: "table" | "dataTable";
  /** 一覧に出す名前。データ表は見出し、表は "" （画面が「表 {ordinal}」と書く） */
  label: string;
  /** table ブロックの出てくる順（1 から）。データ表は 0 */
  ordinal: number;
  /** 読めていれば表の中身。データ表で素材がまだ読めていないときは null（load で読む） */
  data: TableData | null;
  /** data が null のときに素材から読む */
  load?: () => Promise<TableData>;
};

/** ブロックの木から、表を出てくる順に一覧する。only を渡すと、その id の表だけ中身を読む（ほかは一覧に入れない） */
export function collectNoteTables(blocks: any[] | null | undefined, only?: ReadonlySet<string>): NoteTable[] {
  const out: NoteTable[] = [];
  let tableNo = 0;
  const walk = (list: any[] | null | undefined) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "table") {
        tableNo += 1;
        if (only && !only.has(String(b.id ?? ""))) {
          walk(b.children);
          continue;
        }
        const data = readTableData(b);
        if (data && data.headers.length > 0) {
          out.push({ id: String(b.id ?? ""), kind: "table", label: "", ordinal: tableNo, data });
        }
      } else if (b.type === "dataTable" && (!only || only.has(String(b.id ?? "")))) {
        const source = parseDataTableSource(b.props?.source);
        if (source) {
          const caption = String(b.props?.caption ?? "").trim() || defaultCaption(source.fileName);
          const peeked = peekDataTableFromBlock(b);
          out.push({
            id: String(b.id ?? ""),
            kind: "dataTable",
            label: caption,
            ordinal: 0,
            data: peeked && peeked.headers.length > 0 ? { headers: peeked.headers, rows: peeked.rows } : null,
            load: async () => {
              const d = await loadDataTable(source);
              return { headers: d.headers, rows: d.rows };
            },
          });
        }
      }
      walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/**
 * 表の 1 列を、複数行の欄に入れる行にする（見出し行は含まない。空のセルは除く）。
 * numeric のときは、全体が数に読めるセルだけ数の書き方（桁区切り・全角を直したもの）にそろえる
 */
export function columnToLines(data: TableData, columnIndex: number, numeric: boolean): string[] {
  const out: string[] = [];
  for (const row of data.rows) {
    const cell = (row[columnIndex] ?? "").trim();
    if (cell === "") continue;
    if (numeric) {
      const n = parseStrictNumber(cell);
      out.push(n === null ? cell : String(n));
    } else {
      out.push(cell);
    }
  }
  return out;
}
