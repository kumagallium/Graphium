// 「参照しない」の素材を開くデータ表を、AI に見せる本文と表の一覧から外す。
//
// データ表の列名と行は、本文ではなく素材から読んだもの。素材をまだ読めていないときと同じ形にすると、
// 表を読む側（blocks/calc/table-scope.ts）は列も値も出さない。
// 呼ぶ前に ensureAiGate を待つこと（判定できないあいだは、どのデータ表も外れる）。

import { buildTableIndex, collectTableColumns } from "../../blocks/calc/table-scope";
import { parseDataTableSource, serializeDataTableSource } from "../../blocks/data-table/source";
import { computeTableDisplayNames } from "../table-meta/auto-name";
import { isMediaExcludedFromAi } from "./ai-gate";

export function withoutExcludedTables(blocks: any[]): any[] {
  return blocks.map((b) => {
    if (!b || typeof b !== "object") return b;
    const next = Array.isArray(b.children) && b.children.length > 0 ? { ...b, children: withoutExcludedTables(b.children) } : b;
    const source = b.type === "dataTable" ? parseDataTableSource(b.props?.source) : null;
    if (!source?.fileId || !isMediaExcludedFromAi(source.fileId)) return next;
    return { ...next, props: { ...b.props, source: serializeDataTableSource({ ...source, fileId: undefined }) } };
  });
}

/**
 * 本文の表の名前と列名（値は含まない）。AI に、どの表のどの列があるかを伝えるときに使う。
 * 計算ブロックと Python ブロックが読む一覧（publishTableColumns）と同じ作り方・同じ並び
 */
export function tableColumnNamesForAi(
  blocks: any[],
  store: { getCaption: (blockId: string) => string; calcWritebacks?: Record<string, unknown[]> | null },
): { name: string; columns: string[] }[] {
  const shown = withoutExcludedTables(blocks);
  const names = computeTableDisplayNames(shown, store.getCaption);
  const index = buildTableIndex(collectTableColumns(shown, names, store.calcWritebacks));
  return Object.entries(index).map(([name, columns]) => ({ name, columns: Object.keys(columns) }));
}
