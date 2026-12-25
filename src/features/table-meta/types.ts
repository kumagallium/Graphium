// テーブル注釈（tableMeta）のヘルパー
//
// 「テーブルの種類」ではなく「列の種類」で表現する（docs/internal/table-column-properties-design.md）。
// 記録テーブル・インデックステーブルという 2 つの種類は、実体としてはどちらも
// 「1 列目のふるまい」だった。種類を増やす代わりに列へふるまいを注釈する形に
// 一般化することで、テーブル自体は 1 種類に戻る。
//
// データは今後もただの Markdown テーブル（セルは文字列）で、名前と列のふるまいだけを
// この注釈層に持つ。書き出せば普通の表として残る — Notion の「アプリ専用 DB」とは
// ここで決定的に分かれる。
//
// 型そのものは他のサイドストア（mediaInlineLabels / mediaOcr）と揃えて
// lib/document-types.ts に置いている。

import type { ColumnType, TableMeta, TableSource } from "../../lib/document-types";
import { ownGet, ownSet } from "../../lib/own-table";

export type { ColumnType, TableMeta, TableSource };

// 列名は利用者や他人が決める文字列なので、自前のキーだけを引く。
// 値が配列でない列（外から来た注釈）は、ふるまいの無い列として扱う

/** 列のふるまい。無ければ [] */
export function columnTypesOf(
  columns: Record<string, ColumnType[]> | undefined,
  columnName: string
): ColumnType[] {
  const types = ownGet(columns, columnName);
  return Array.isArray(types) ? types : [];
}

/** [列名, ふるまい] の並び。配列でない値の列は除く */
export function columnTypeEntries(
  columns: Record<string, ColumnType[]> | undefined
): [string, ColumnType[]][] {
  return Object.entries(columns ?? {}).filter(([, types]) => Array.isArray(types));
}

/** その型のふるまいを持つ列があるか */
export function hasColumnType(
  meta: TableMeta | undefined,
  type: ColumnType
): boolean {
  if (!meta?.columns) return false;
  return columnTypeEntries(meta.columns).some(([, types]) => types.includes(type));
}

/** その型のふるまいが付いている列名（複数あれば最初の 1 つ）。無ければ undefined */
export function findColumnNameByType(
  meta: TableMeta | undefined,
  type: ColumnType
): string | undefined {
  if (!meta?.columns) return undefined;
  for (const [name, types] of columnTypeEntries(meta.columns)) {
    if (types.includes(type)) return name;
  }
  return undefined;
}

/** 列に 1 つのふるまいを足した columns を返す（既にあれば元のまま） */
export function withColumnType(
  columns: Record<string, ColumnType[]> | undefined,
  columnName: string,
  type: ColumnType
): Record<string, ColumnType[]> {
  const current = columnTypesOf(columns, columnName);
  if (current.includes(type)) return { ...columns };
  return { ...columns, [columnName]: [...current, type] };
}

/** その型のふるまいを全列から外した columns を返す。空になった列は落とす */
export function withoutColumnType(
  columns: Record<string, ColumnType[]> | undefined,
  type: ColumnType
): Record<string, ColumnType[]> {
  const next: Record<string, ColumnType[]> = {};
  for (const [name, types] of columnTypeEntries(columns)) {
    const kept = types.filter((t) => t !== type);
    if (kept.length > 0) ownSet(next, name, kept);
  }
  return next;
}

/** 中身が空（保存する意味が無い）か。空エントリを残さないための判定 */
export function isTableMetaEmpty(meta: TableMeta | undefined): boolean {
  if (!meta) return true;
  if (meta.caption && meta.caption.length > 0) return false;
  if (meta.columns && Object.keys(meta.columns).length > 0) return false;
  if (meta.noteLinks && Object.keys(meta.noteLinks).length > 0) return false;
  if (meta.choices && Object.keys(meta.choices).length > 0) return false;
  if (meta.source) return false;
  if (meta.edgeLabels && Object.keys(meta.edgeLabels).length > 0) return false;
  return true;
}

/**
 * 1 列分の数値データ。unit は列内で単位表記が揃っていたときだけ入る（例: "g", "g/mol"）。
 * values はデータ行と 1 対 1 で、数値として読めないセル（空欄・"n.d." など）は null。
 * 詰めると行の位置が失われ、列どうしの計算・添字・書き戻しが隣の行とずれる
 */
export type TableColumnData = {
  values: (number | null)[];
  unit?: string;
  /**
   * セルごとの単位表記（values と同じ並び、単位の無いセルは ""）。列内で単位が
   * 揃わないときだけ入る。列としては素の数値に落とすが、1 セルを読む cell() は
   * そのセル自身の単位で返す
   */
  cellUnits?: string[];
};

/**
 * 表示名 → 行の名前（1 列目のテキスト）をデータ行の順に。cell("表", "行", "列") が
 * 行を引くのに使う。TableColumnData.values と同じ行の並び
 */
export type TableRowNamesIndex = Record<string, string[]>;

/**
 * 表示名 → 列名 → 列データ。計算ブロックなど「表を読む側」への配布形。
 * JSON 化できる素のオブジェクトにして、ストア経由の同値比較を単純に保つ
 */
export type TableColumnsIndex = Record<string, Record<string, TableColumnData>>;

/** 計算ブロックの結果を、チャートが読む形にしたもの（blocks/calc/chart-table.ts が作る） */
export type CalcChartTable = {
  /** 列の変数名。チャートの設定はこれで列を指す */
  names: string[];
  /** 画面に出す列の名前（注釈と単位）。names と同じ順 */
  headers: string[];
  rows: string[][];
  /** 参照先に選んだ直後の x と y（headers の名前） */
  suggested: { x: string; y: string[] };
};

/** 計算ブロックが公開する、チャートの元データ */
export type CalcChartSource = {
  /** 中身を決めるもの（式・表の値など）。同じなら前の公開をそのまま使う */
  signature: string;
  /** 計算の名前（無ければ ""） */
  name: string;
  /** 表にできる列があるか。チャートの候補に出すかを、中身を作らずに決める */
  hasColumns: boolean;
  /** 中身。何度呼んでも同じものを返す。計算していない画面では null */
  read: () => CalcChartTable | null;
};
