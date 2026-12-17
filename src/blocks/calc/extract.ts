// 計算の結果の表を、ふつうの表ブロックとして取り出す
//
// 計算ブロックの中の表は途中を確かめるための表示で、書き換えもチャートの元にもできない。
// 使いたい結果は、本文の表に取り出してから使う。
//
// 設計の決め事:
// - 書き込みは ⇥ の書き戻し（writeback.ts）と同じ道を通る。props.targets に 1 列 1 件で持つ
// - キーは `変数名#番号`、表から直に読んだ列は `["表","列"]#番号`。⇥ は変数 1 つに書き戻し先 1 つ
//   なので、取り出しは別のキーにして、どちらも使えるようにする。変数名に # は使えないため、
//   この形を知らない版は値の無い書き戻しとして読み飛ばす
// - 単位は見出しに書き、セルは数だけにする。見出しの単位を target.unit に控えておき、いつも
//   その単位に直して書く（式の単位を変えたときに、見出しと数が食い違わないように）

import type { TableColumnData, TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";
import type { CalcViewColumn, CalcViewGroup } from "./table-view";
import { assignedVariableOf, autoVariableName, type CalcTarget, type CalcTargets } from "./writeback";

export type ExtractSource = { name: string } | { table: string; column: string };

export const isExtractTarget = (target: CalcTarget): boolean => target.unit !== undefined;

/** targets のキー → 何を書くか */
export function extractSourceOf(key: string): ExtractSource | null {
  const at = key.lastIndexOf("#");
  if (at <= 0) return null;
  const body = key.slice(0, at);
  if (!body.startsWith("[")) return { name: body };
  try {
    const [table, column] = JSON.parse(body) as unknown[];
    return typeof table === "string" && typeof column === "string" ? { table, column } : null;
  } catch {
    return null;
  }
}

/** 表から直に読んだ列のセルの文字。1 列目（行の名前）は、書いてあるとおりの文字を使う */
export function readColumnTexts(
  { table, column }: { table: string; column: string },
  tables?: TableColumnsIndex | null,
  rowNames?: TableRowNamesIndex | null,
): string[] | null {
  const data: TableColumnData | undefined = tables?.[table]?.[column];
  if (!data) return null;
  if (Object.keys(tables![table])[0] === column && rowNames?.[table]) return rowNames[table];
  return data.values.map((v, i) => (v === null ? "" : [String(v), data.cellUnits?.[i]].filter(Boolean).join(" ")));
}

type Column = { body: string; header: string; unit: string; texts: string[] };

export type Extraction = {
  /** 名前の無い行に変数名を付けたあとの式（⇥ と同じ決まり） */
  source: string;
  headers: string[];
  rows: string[][];
  /** targets に足す分。tableBlockId は表を入れたあとに決まる */
  targets: (tableBlockId: string) => CalcTargets;
};

/** まとまりの中の、式の行から来た列の変数名（同じ名前へ代入し直していたら、最後の行だけ） */
function variableOf(column: CalcViewColumn, lines: string[]): string | null {
  if (!column.id.startsWith("line:")) return null;
  const index = Number(column.id.slice("line:".length));
  const name = assignedVariableOf(lines[index] ?? "");
  return name && !lines.slice(index + 1).some((l) => assignedVariableOf(l) === name) ? name : null;
}

/** 結果の表 1 つを、表ブロックの中身と書き戻しの設定にする */
export function planExtraction(
  group: CalcViewGroup,
  opts: {
    /** このブロックの式 */
    source: string;
    /** 上のブロックから借りた行。列の id の行番号は、これを前に置いて数えている */
    borrowed: string[];
    targets: CalcTargets;
    tables?: TableColumnsIndex | null;
    rowNames?: TableRowNamesIndex | null;
    prettyUnit: (unit: string) => string;
    rowNameHeader: string;
  },
): Extraction {
  const { borrowed, tables, rowNames } = opts;
  const own = opts.source.split("\n");
  const columns: Column[] = [];

  if (group.rowLabels && group.tables.length === 1) {
    const table = group.tables[0];
    const column = Object.keys(tables?.[table] ?? {})[0];
    const read = column !== undefined ? { table, column } : null;
    const texts = read && readColumnTexts(read, tables, rowNames);
    if (read && texts) columns.push({ body: JSON.stringify([table, read.column]), header: read.column || opts.rowNameHeader, unit: "", texts });
  }
  for (const c of group.columns) {
    if (!c.id.startsWith("line:")) {
      const texts = c.origin && readColumnTexts(c.origin, tables, rowNames);
      if (!c.origin || !texts) continue;
      const unit = tables?.[c.origin.table]?.[c.origin.column]?.unit ?? "";
      columns.push({ body: JSON.stringify([c.origin.table, c.origin.column]), header: c.name, unit, texts });
      continue;
    }
    const at = Number(c.id.slice("line:".length)) - borrowed.length;
    if (at >= 0 && !assignedVariableOf(own[at] ?? "")) {
      own[at] = `${autoVariableName([...borrowed, ...own].join("\n"))} = ${(own[at] ?? "").trim()}`;
    }
    const name = variableOf(c, [...borrowed, ...own]);
    if (name) columns.push({ body: name, header: c.label ?? name, unit: c.unit, texts: c.fullCells });
  }

  // 見出しは列を引く鍵になるので、同じ名前を 2 つ作らない
  const seen = new Set<string>();
  const headers = columns.map((c) => {
    const base = (c.unit ? `${c.header} (${opts.prettyUnit(c.unit)})` : c.header).trim();
    let header = base;
    for (let n = 2; seen.has(header); n += 1) header = `${base} ${n}`;
    seen.add(header);
    return header;
  });
  const n = 1 + Math.max(0, ...Object.keys(opts.targets).map((k) => Number(k.slice(k.lastIndexOf("#") + 1))).filter(Number.isInteger));
  return {
    source: own.join("\n"),
    headers,
    rows: Array.from({ length: group.rowCount }, (_, r) => columns.map((c) => c.texts[r] ?? "")),
    targets: (tableBlockId) =>
      Object.fromEntries(columns.map((c, i) => [`${c.body}#${n}`, { tableBlockId, column: headers[i], unit: c.unit }])),
  };
}

/** このまとまりを取り出した表が残っていれば、その blockId */
export function extractedTableOf(group: CalcViewGroup, lines: string[], targets: CalcTargets, liveTableIds: ReadonlySet<string>): string | null {
  const names = new Set(group.columns.map((c) => variableOf(c, lines)).filter((n): n is string => n !== null));
  for (const [key, target] of Object.entries(targets)) {
    if (!isExtractTarget(target) || !liveTableIds.has(target.tableBlockId)) continue;
    const source = extractSourceOf(key);
    if (source && "name" in source && names.has(source.name)) return target.tableBlockId;
  }
  return null;
}
