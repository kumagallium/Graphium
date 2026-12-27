// 計算ブロックの結果を、チャートの元データとして渡す
//
// 設計の決め事:
// - チャートが列を覚えるのは変数名（names）。画面に出すのは「注釈 (単位)」（headers）。
//   注釈や単位は書き換えられるので、それで列を指すとチャートが切れる
// - 測った点の違うまとまりも 1 つの表に並べる（1 つの計算ブロック = 参照先 1 つ）。x と y の組は
//   suggested で同じまとまりから選ぶ
// - 中身（全行の文字）は、チャートが読むときに初めて作る

import type { CalcChartTable, TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";
import { prettyUnit } from "./calc-table-view";
import type { CalcView, CalcViewColumn } from "./table-view";
import { ownGet } from "../../lib/own-table";

type Column = { name: string; header: string; result: boolean; texts: string[] };

const unique = (name: string, used: Set<string>): string => {
  let out = name;
  for (let n = 2; used.has(out); n += 1) out = `${name} ${n}`;
  used.add(out);
  return out;
};

export function calcChartTable(
  view: CalcView,
  tables?: TableColumnsIndex | null,
  rowNames?: TableRowNamesIndex | null,
): CalcChartTable | null {
  // 同じ名前へ代入し直していたら、最後の行の値だけを使う（式の中でその名前が指すものと同じ）
  const lineOf = (c: CalcViewColumn) => Number(/^line:(\d+)$/.exec(c.id)?.[1] ?? -1);
  const last = new Map<string, number>();
  for (const c of view.groups.flatMap((g) => g.columns)) last.set(c.name, Math.max(last.get(c.name) ?? -1, lineOf(c)));

  const groups = view.groups.map((g): Column[] => {
    const columns = g.columns
      .filter((c) => lineOf(c) < 0 || last.get(c.name) === lineOf(c))
      .map((c): Column => ({
        name: c.name,
        header: [c.heading ?? c.label ?? c.name, c.unit && `(${prettyUnit(c.unit)})`].filter(Boolean).join(" "),
        result: c.role === "result",
        texts: c.texts(),
      }));
    const table = g.rowLabels && g.tables.length === 1 ? g.tables[0] : undefined;
    const first = table === undefined ? undefined : Object.keys(ownGet(tables, table) ?? {})[0];
    if (table === undefined || first === undefined || !ownGet(rowNames, table)) return columns;
    return [{ name: first, header: first, result: false, texts: ownGet(rowNames, table)! }, ...columns];
  }).filter((g) => g.length > 0);
  if (groups.length === 0) return null;

  const usedNames = new Set<string>();
  const usedHeaders = new Set<string>();
  for (const c of groups.flat()) {
    c.name = unique(c.name, usedNames);
    c.header = unique(c.header, usedHeaders);
  }
  const all = groups.flat();
  // はじめに描くのは結果だけ（入力も途中も描くと、桁の違う線が重なって読めない）
  const main = [...groups].reverse().find((g) => g.some((c) => c.result)) ?? groups[groups.length - 1];
  const x = main[0];
  const results = main.filter((c) => c.result && c !== x);
  const length = Math.max(...all.map((c) => c.texts.length));
  return {
    names: all.map((c) => c.name),
    headers: all.map((c) => c.header),
    rows: Array.from({ length }, (_, r) => all.map((c) => c.texts[r] ?? "")),
    suggested: { x: x.header, y: (results.length > 0 ? results : main.filter((c) => c !== x)).map((c) => c.header) },
  };
}
